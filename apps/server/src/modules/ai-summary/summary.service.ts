import type {
  InningsSummariesResponse,
  InningsSummarySocketEvent,
  InningsSummaryStatus,
  InningsSummaryView,
} from '@krikbuzz/shared';
import type { AIProvider, AIProviderName } from '../ai/ai-provider.interface.js';
import { getAIProvider } from '../ai/ai.registry.js';
import { withAIMetrics } from '../ai/ai-metrics.js';
import type {
  CommentaryProvider,
  InningsSummary,
  Prisma,
  PrismaClient,
} from '../../generated/prisma/client.js';
import { createModuleLogger } from '../../config/logger.js';
import { getPrisma } from '../../lib/prisma.js';
import { incCounter, observeSeconds } from '../../lib/metrics.js';
import { NotFoundError } from '../../utils/errors.js';
import { emitRealtimeEvent } from '../../websocket/realtime-events.notifier.js';
import { buildInningsSummaryEvidence } from './summary-evidence.service.js';
import { enqueueNotification } from '../notifications/notifications.service.js';

const log = createModuleLogger('ai-summary');

type DbClient = PrismaClient | Prisma.TransactionClient;

function toProviderEnum(name: AIProviderName): CommentaryProvider {
  switch (name) {
    case 'gemini':
      return 'GEMINI';
    case 'groq':
      return 'GROQ';
    case 'openrouter':
      return 'OPENROUTER';
    case 'bedrock':
      return 'BEDROCK';
    case 'mock':
      return 'MOCK';
  }
}

/**
 * Creates the durable PENDING summary row for a completed innings inside the
 * ball transaction. Idempotent: unique `inningsId` means one summary per
 * innings row, and re-running never creates a duplicate or regenerates one.
 */
export async function enqueueInningsSummary(
  db: DbClient,
  input: { matchId: string; inningsId: string; cycleNumber: number; inningsNumber: number },
): Promise<void> {
  await db.inningsSummary.upsert({
    where: { inningsId: input.inningsId },
    update: {},
    create: {
      matchId: input.matchId,
      inningsId: input.inningsId,
      cycleNumber: input.cycleNumber,
      inningsNumber: input.inningsNumber,
      generationStatus: 'PENDING',
    },
  });
}

export interface SummaryProcessOptions {
  provider?: AIProvider | null;
  now?: Date;
  limit?: number;
  maxAttempts?: number;
  publish?: (matchId: string, event: InningsSummarySocketEvent) => void;
}

export interface SummaryProcessResult {
  claimed: number;
  completed: number;
  failed: number;
  retried: number;
}

/**
 * One pass of the durable AI innings-summary outbox worker.
 *
 * - Claims due PENDING jobs atomically (conditional update → PROCESSING).
 * - Builds verified evidence from persisted Innings/Ball rows.
 * - Generates the narrative through the AI provider, validates it, stores
 *   COMPLETED once.
 * - Publishes a `summary` realtime event and enqueues an opt-in push
 *   notification after the commit.
 * - Retries with backoff; terminal FAILED after maxAttempts.
 * - Leaves jobs PENDING when no provider is configured (never fabricates).
 */
export async function processPendingSummaries(
  prisma: PrismaClient,
  options: SummaryProcessOptions = {},
): Promise<SummaryProcessResult> {
  const provider = options.provider === undefined ? getAIProvider() : options.provider;
  const now = options.now ?? new Date();
  const limit = options.limit ?? 10;
  const maxAttempts = options.maxAttempts ?? 4;
  const result: SummaryProcessResult = { claimed: 0, completed: 0, failed: 0, retried: 0 };
  if (!provider) return result;

  // Recover jobs stuck in PROCESSING (worker crash) after 60 seconds.
  await prisma.inningsSummary.updateMany({
    where: {
      generationStatus: 'PROCESSING',
      updatedAt: { lt: new Date(now.getTime() - 60_000) },
    },
    data: { generationStatus: 'PENDING', nextRetryAt: now },
  });

  const due = await prisma.inningsSummary.findMany({
    where: {
      generationStatus: 'PENDING',
      OR: [{ nextRetryAt: null }, { nextRetryAt: { lte: now } }],
    },
    orderBy: { createdAt: 'asc' },
    take: limit,
    select: { id: true, matchId: true, inningsId: true, attempts: true, createdAt: true },
  });

  for (const job of due) {
    const claim = await prisma.inningsSummary.updateMany({
      where: { id: job.id, generationStatus: 'PENDING' },
      data: {
        generationStatus: 'PROCESSING',
        attempts: { increment: 1 },
        lastAttemptAt: now,
      },
    });
    if (claim.count !== 1) continue;
    result.claimed += 1;
    const attempts = job.attempts + 1;

    try {
      if (!provider.generateInningsSummary) {
        throw Object.assign(new Error('Provider does not support innings summaries'), {
          code: 'SUMMARY_UNSUPPORTED',
          terminal: true,
        });
      }
      const built = await buildInningsSummaryEvidence(prisma, job.matchId, job.inningsId);
      if (!built) {
        throw Object.assign(new Error('Innings evidence missing'), {
          code: 'EVIDENCE_MISSING',
          terminal: true,
        });
      }
      const generated = await withAIMetrics('summary', provider.name, () =>
        provider.generateInningsSummary!(built.evidence),
      );
      const text = generated.summary.replace(/\s+/g, ' ').trim().slice(0, 1200);
      if (text.length < 20) {
        throw Object.assign(new Error('Empty innings summary'), { code: 'EMPTY_SUMMARY' });
      }

      const done = await prisma.inningsSummary.updateMany({
        where: { id: job.id, generationStatus: 'PROCESSING' },
        data: {
          text,
          provider: toProviderEnum(provider.name),
          model: provider.model,
          generationStatus: 'COMPLETED',
          processedAt: now,
          lastErrorCode: null,
          nextRetryAt: null,
        },
      });
      if (done.count === 1) {
        result.completed += 1;
        incCounter('krikbuzz_innings_summary_jobs_total', 'Innings summary jobs by outcome', {
          outcome: 'completed',
        });
        observeSeconds(
          'krikbuzz_innings_summary_latency_seconds',
          'Time from innings completion to AI summary',
          Math.max(0, (now.getTime() - job.createdAt.getTime()) / 1000),
        );
        const row = await prisma.inningsSummary.findUnique({ where: { id: job.id } });
        if (row) {
          const view = toInningsSummaryView(row);
          const event: InningsSummarySocketEvent = {
            type: 'summary',
            matchId: row.matchId,
            summary: view,
          };
          try {
            if (options.publish) options.publish(row.matchId, event);
            else emitRealtimeEvent(row.matchId, event);
          } catch (publishErr) {
            log.warn(
              { jobId: job.id, err: (publishErr as Error).message },
              'Innings summary publish failed',
            );
          }
          // Opt-in push notification for the generated summary (broadcast to
          // fans who enabled the `summaries` preference). Never blocks the job.
          await enqueueNotification(prisma, {
            eventType: 'INNINGS_SUMMARY',
            matchId: row.matchId,
            userId: null,
            dedupeKey: `summary:${row.id}`,
            payload: { inningsId: row.inningsId, summary: view.summary ?? '' },
          }).catch(() => undefined);
        }
      }
    } catch (err) {
      const code =
        err && typeof err === 'object' && 'code' in err
          ? String((err as { code: unknown }).code).slice(0, 80)
          : 'SUMMARY_FAILED';
      const terminal = Boolean(
        err &&
        typeof err === 'object' &&
        'terminal' in err &&
        (err as { terminal?: boolean }).terminal,
      );
      if (attempts >= maxAttempts || terminal) {
        await prisma.inningsSummary.updateMany({
          where: { id: job.id, generationStatus: 'PROCESSING' },
          data: {
            generationStatus: 'FAILED',
            lastErrorCode: code,
            processedAt: now,
            nextRetryAt: null,
          },
        });
        result.failed += 1;
        incCounter('krikbuzz_innings_summary_jobs_total', 'Innings summary jobs by outcome', {
          outcome: 'failed',
        });
        log.warn(
          { jobId: job.id, matchId: job.matchId, attempts, code },
          'Innings summary job failed',
        );
      } else {
        const delayMs = Math.min(2 ** attempts * 1000, 30_000);
        await prisma.inningsSummary.updateMany({
          where: { id: job.id, generationStatus: 'PROCESSING' },
          data: {
            generationStatus: 'PENDING',
            lastErrorCode: code,
            nextRetryAt: new Date(now.getTime() + delayMs),
          },
        });
        result.retried += 1;
      }
    }
  }

  return result;
}

export interface SummaryWorker {
  stop: () => void;
  runOnce: () => Promise<SummaryProcessResult>;
}

/** Background worker polling the durable innings-summary outbox. */
export function startSummaryWorker(
  prisma: PrismaClient,
  options: { provider: AIProvider | null; intervalMs: number; maxAttempts: number },
): SummaryWorker {
  let stopped = false;
  let running = false;
  let timer: NodeJS.Timeout | null = null;
  const empty: SummaryProcessResult = { claimed: 0, completed: 0, failed: 0, retried: 0 };

  const runOnce = async (): Promise<SummaryProcessResult> => {
    if (running) return empty;
    running = true;
    try {
      const res = await processPendingSummaries(prisma, {
        provider: options.provider,
        maxAttempts: options.maxAttempts,
      });
      if (res.completed > 0 || res.failed > 0) {
        log.info(res, 'Innings summary worker pass complete');
      }
      return res;
    } catch (err) {
      log.warn({ err: (err as Error).message }, 'Innings summary worker pass failed');
      return empty;
    } finally {
      running = false;
    }
  };

  const loop = () => {
    if (stopped) return;
    void runOnce().finally(() => {
      if (!stopped) {
        timer = setTimeout(loop, options.intervalMs);
        timer.unref?.();
      }
    });
  };

  if (options.provider) {
    timer = setTimeout(loop, 150);
    timer.unref?.();
  } else {
    log.warn('AI provider not configured — innings summary jobs remain PENDING');
  }

  return {
    stop: () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      timer = null;
    },
    runOnce,
  };
}

function providerDisplayName(provider: CommentaryProvider): string {
  return provider.toLowerCase();
}

export function toInningsSummaryView(row: InningsSummary): InningsSummaryView {
  const status = row.generationStatus as InningsSummaryStatus;
  return {
    id: row.id,
    matchId: row.matchId,
    inningsId: row.inningsId,
    cycleNumber: row.cycleNumber,
    inningsNumber: row.inningsNumber,
    status,
    summary: status === 'COMPLETED' ? row.text : null,
    provider: status === 'COMPLETED' ? providerDisplayName(row.provider) : null,
    model: status === 'COMPLETED' ? row.model : null,
    generatedAt: status === 'COMPLETED' ? (row.processedAt?.toISOString() ?? null) : null,
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * Lists AI innings summaries for a match. Defaults to the match's current
 * cycle (what the Match Centre shows); pass `cycle` to read a historical cycle.
 * `aiConfigured` lets the UI show an honest "unavailable" state when jobs are
 * pending because no AI provider is configured.
 */
export async function listInningsSummaries(
  matchId: string,
  cycle?: number,
): Promise<InningsSummariesResponse> {
  const prisma = getPrisma();
  const match = await prisma.match.findUnique({
    where: { id: matchId },
    select: { id: true, cycleNumber: true },
  });
  if (!match) throw new NotFoundError(`Match "${matchId}" not found`);
  const cycleNumber = cycle ?? match.cycleNumber;
  const rows = await prisma.inningsSummary.findMany({
    where: { matchId, cycleNumber },
    orderBy: { inningsNumber: 'asc' },
  });
  return {
    matchId,
    cycleNumber,
    summaries: rows.map(toInningsSummaryView),
    aiConfigured: getAIProvider() !== null,
  };
}
