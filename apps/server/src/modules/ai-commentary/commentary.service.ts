import {
  ballLabel,
  describeBall,
  type CommentaryHistoryResponse,
  type CommentarySocketEvent,
  type CommentaryView,
} from '@krikbuzz/shared';
import { formatOvers } from '@krikbuzz/cricket-engine';
import type {
  AIProvider,
  AIProviderName,
  CommentaryEvidence,
} from '../ai/ai-provider.interface.js';
import { getAIProvider } from '../ai/ai.registry.js';
import type { CommentaryProvider, PrismaClient } from '../../generated/prisma/client.js';
import { createModuleLogger } from '../../config/logger.js';
import { getPrisma } from '../../lib/prisma.js';
import { incCounter, observeSeconds } from '../../lib/metrics.js';
import { NotFoundError } from '../../utils/errors.js';
import { emitRealtimeEvent } from '../../websocket/realtime-events.notifier.js';
import { withAIMetrics } from '../ai/ai-metrics.js';

const log = createModuleLogger('ai-commentary');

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

function providerDisplayName(provider: CommentaryProvider): string {
  return provider.toLowerCase();
}

/**
 * Builds the verified delivery context for one persisted ball. Score/wickets
 * are computed from persisted deliveries up to and including this ball.
 */
export async function buildCommentaryEvidence(
  prisma: PrismaClient,
  matchId: string,
  sequence: number,
): Promise<CommentaryEvidence | null> {
  const ball = await prisma.ball.findUnique({
    where: { matchId_sequence: { matchId, sequence } },
    include: { striker: true, bowler: true, dismissedBatter: true },
  });
  if (!ball) return null;
  const nonStriker = ball.nonStrikerId
    ? await prisma.player.findUnique({
        where: { id: ball.nonStrikerId },
        select: { name: true },
      })
    : null;

  const [innings, match, inningsBalls] = await Promise.all([
    prisma.innings.findUnique({
      where: { id: ball.inningsId },
      include: { battingTeam: true, bowlingTeam: true },
    }),
    prisma.match.findUnique({ where: { id: matchId }, select: { cycleNumber: true } }),
    prisma.ball.findMany({
      where: { inningsId: ball.inningsId, sequence: { lte: ball.sequence } },
      orderBy: { sequence: 'asc' },
      select: {
        sequence: true,
        overNumber: true,
        deliveryNumber: true,
        totalRuns: true,
        isLegal: true,
        wicketType: true,
        battingRuns: true,
        extras: true,
        extraType: true,
      },
    }),
  ]);
  if (!innings || !match) return null;

  let runs = 0;
  let wickets = 0;
  let legalBalls = 0;
  for (const b of inningsBalls) {
    runs += b.totalRuns;
    if (b.isLegal) legalBalls += 1;
    if (b.wicketType && b.wicketType !== 'RETIRED_HURT') wickets += 1;
  }

  const priorToCurrent = inningsBalls.filter((b) => b.sequence < ball.sequence);
  const previousDeliveries = priorToCurrent.slice(-3).map((b) => {
    const label = ballLabel({
      battingRuns: b.battingRuns,
      extras: b.extras,
      isLegal: b.isLegal,
      extraType: b.extraType,
      wicketType: b.wicketType,
    });
    const description = describeBall({
      battingRuns: b.battingRuns,
      extras: b.extras,
      isLegal: b.isLegal,
      extraType: b.extraType,
      wicketType: b.wicketType,
    });
    return `${b.overNumber}.${b.deliveryNumber} ${label}: ${description}`;
  });

  const kind =
    ball.extraType === 'WIDE'
      ? 'WIDE'
      : ball.extraType === 'NO_BALL'
        ? 'NO_BALL'
        : ball.extraType === 'BYE'
          ? 'BYE'
          : ball.extraType === 'LEG_BYE'
            ? 'LEG_BYE'
            : 'NORMAL';

  const label = ballLabel({
    battingRuns: ball.battingRuns,
    extras: ball.extras,
    isLegal: ball.isLegal,
    extraType: ball.extraType,
    wicketType: ball.wicketType,
  });
  const description = describeBall({
    battingRuns: ball.battingRuns,
    extras: ball.extras,
    isLegal: ball.isLegal,
    extraType: ball.extraType,
    wicketType: ball.wicketType,
  });

  return {
    matchId,
    cycleNumber: match.cycleNumber,
    inningsNumber: innings.inningsNumber,
    battingTeam: innings.battingTeam.name,
    bowlingTeam: innings.bowlingTeam.name,
    striker: ball.striker?.name ?? null,
    nonStriker: nonStriker?.name ?? null,
    bowler: ball.bowler?.name ?? null,
    delivery: {
      kind,
      label,
      description,
      battingRuns: ball.battingRuns,
      extras: ball.extras,
      totalRuns: ball.totalRuns,
      isLegal: ball.isLegal,
      extraType: ball.extraType,
      wicketType: ball.wicketType,
      dismissedBatter: ball.dismissedBatter?.name ?? null,
      overNumber: ball.overNumber,
      deliveryNumber: ball.deliveryNumber,
    },
    scoreAfterDelivery: { runs, wickets, legalBalls, overs: formatOvers(legalBalls) },
    previousDeliveries,
  };
}

export interface CommentaryProcessOptions {
  provider?: AIProvider | null;
  now?: Date;
  limit?: number;
  maxAttempts?: number;
  publish?: (matchId: string, event: CommentarySocketEvent) => void;
}

export interface CommentaryProcessResult {
  claimed: number;
  completed: number;
  failed: number;
  retried: number;
}

/**
 * One pass of the durable commentary outbox worker.
 *
 * - Claims due PENDING jobs atomically (conditional update → PROCESSING).
 * - Generates commentary through the AI provider and stores COMPLETED once.
 * - Retries failures with exponential backoff; after maxAttempts marks FAILED.
 * - Publishes the commentary event only after the COMPLETED update commits.
 * - Leaves jobs PENDING when no provider is configured (never fabricates).
 */
export async function processPendingCommentary(
  prisma: PrismaClient,
  options: CommentaryProcessOptions = {},
): Promise<CommentaryProcessResult> {
  const provider = options.provider === undefined ? getAIProvider() : options.provider;
  const now = options.now ?? new Date();
  const limit = options.limit ?? 10;
  const maxAttempts = options.maxAttempts ?? 4;
  const result: CommentaryProcessResult = { claimed: 0, completed: 0, failed: 0, retried: 0 };
  if (!provider) return result;

  // Recover jobs stuck in PROCESSING (worker crash) after 60 seconds.
  await prisma.commentary.updateMany({
    where: {
      generationStatus: 'PROCESSING',
      updatedAt: { lt: new Date(now.getTime() - 60_000) },
    },
    data: { generationStatus: 'PENDING', nextRetryAt: now },
  });

  const due = await prisma.commentary.findMany({
    where: {
      generationStatus: 'PENDING',
      OR: [{ nextRetryAt: null }, { nextRetryAt: { lte: now } }],
    },
    orderBy: { createdAt: 'asc' },
    take: limit,
    select: { id: true, matchId: true, ballSequence: true, attempts: true, createdAt: true },
  });

  for (const job of due) {
    const claim = await prisma.commentary.updateMany({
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
      const evidence = await buildCommentaryEvidence(prisma, job.matchId, job.ballSequence);
      if (!evidence)
        throw Object.assign(new Error('Ball evidence missing'), { code: 'EVIDENCE_MISSING' });
      const generated = await withAIMetrics('commentary', provider.name, () =>
        provider.generateCommentary(evidence),
      );
      const text = generated.commentary.replace(/\s+/g, ' ').trim().slice(0, 500);
      if (text.length < 2)
        throw Object.assign(new Error('Empty commentary'), { code: 'EMPTY_COMMENTARY' });

      const done = await prisma.commentary.updateMany({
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
        incCounter('krikbuzz_commentary_jobs_total', 'Commentary outbox jobs by terminal outcome', {
          outcome: 'completed',
        });
        observeSeconds(
          'krikbuzz_commentary_processing_seconds',
          'Time from ball commit to completed AI commentary',
          Math.max(0, (now.getTime() - job.createdAt.getTime()) / 1000),
        );
        const event: CommentarySocketEvent = {
          type: 'commentary',
          matchId: job.matchId,
          seq: job.ballSequence,
          commentary: text,
        };
        try {
          if (options.publish) options.publish(job.matchId, event);
          else emitRealtimeEvent(job.matchId, event);
        } catch (publishErr) {
          // Persistence already committed; a realtime publish failure is logged only.
          log.warn(
            { jobId: job.id, err: (publishErr as Error).message },
            'Commentary publish failed',
          );
        }
      }
    } catch (err) {
      const code =
        err && typeof err === 'object' && 'code' in err
          ? String((err as { code: unknown }).code).slice(0, 80)
          : 'COMMENTARY_FAILED';
      if (attempts >= maxAttempts) {
        await prisma.commentary.updateMany({
          where: { id: job.id, generationStatus: 'PROCESSING' },
          data: {
            generationStatus: 'FAILED',
            lastErrorCode: code,
            processedAt: now,
            nextRetryAt: null,
          },
        });
        result.failed += 1;
        incCounter('krikbuzz_commentary_jobs_total', 'Commentary outbox jobs by terminal outcome', {
          outcome: 'failed',
        });
        log.warn(
          { jobId: job.id, matchId: job.matchId, seq: job.ballSequence, attempts, code },
          'Commentary job exhausted retries',
        );
      } else {
        const delayMs = Math.min(2 ** attempts * 1000, 30_000);
        await prisma.commentary.updateMany({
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

export interface CommentaryWorker {
  stop: () => void;
  runOnce: () => Promise<CommentaryProcessResult>;
}

/** Background worker polling the durable commentary outbox. */
export function startCommentaryWorker(
  prisma: PrismaClient,
  options: { provider: AIProvider | null; intervalMs: number; maxAttempts: number },
): CommentaryWorker {
  let stopped = false;
  let running = false;
  let timer: NodeJS.Timeout | null = null;
  const empty: CommentaryProcessResult = { claimed: 0, completed: 0, failed: 0, retried: 0 };

  const runOnce = async (): Promise<CommentaryProcessResult> => {
    if (running) return empty;
    running = true;
    try {
      const res = await processPendingCommentary(prisma, {
        provider: options.provider,
        maxAttempts: options.maxAttempts,
      });
      if (res.completed > 0 || res.failed > 0) {
        log.info(res, 'Commentary worker pass complete');
      }
      return res;
    } catch (err) {
      log.warn({ err: (err as Error).message }, 'Commentary worker pass failed');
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
    timer = setTimeout(loop, 100);
    timer.unref?.();
  } else {
    log.warn('AI provider not configured — commentary jobs remain PENDING');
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

function toCommentaryView(row: {
  id: string;
  matchId: string;
  ballSequence: number;
  text: string;
  provider: CommentaryProvider;
  createdAt: Date;
}): CommentaryView {
  return {
    id: row.id,
    matchId: row.matchId,
    seq: row.ballSequence,
    commentary: row.text,
    provider: providerDisplayName(row.provider),
    createdAt: row.createdAt.toISOString(),
  };
}

/** Completed commentary lines for a match (latest `limit`, ascending by seq). */
export async function listCompletedCommentary(
  matchId: string,
  limit = 50,
): Promise<CommentaryHistoryResponse> {
  const prisma = getPrisma();
  const match = await prisma.match.findUnique({ where: { id: matchId }, select: { id: true } });
  if (!match) throw new NotFoundError(`Match "${matchId}" not found`);
  const [rows, failed] = await Promise.all([
    prisma.commentary.findMany({
      where: { matchId, generationStatus: 'COMPLETED' },
      orderBy: { ballSequence: 'desc' },
      take: limit,
    }),
    prisma.commentary.findMany({
      where: { matchId, generationStatus: 'FAILED' },
      orderBy: { ballSequence: 'desc' },
      take: limit,
      select: { ballSequence: true },
    }),
  ]);
  return {
    matchId,
    commentary: rows.reverse().map(toCommentaryView),
    failedSequences: failed.map((row) => row.ballSequence).reverse(),
  };
}
