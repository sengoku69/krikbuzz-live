import { DEMO_MATCH_ID } from '@krikbuzz/shared';
import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';

/**
 * Cross-process simulator control state stored in PostgreSQL.
 *
 * In the split production topology the simulator runs in the standalone
 * `worker` process while ADMIN requests arrive at API instances. API instances
 * write `paused` / increment `stepRequests`; the worker polls this row, mirrors
 * the pause flag locally, executes manual steps and refreshes `heartbeatAt` so
 * every API instance can report whether a simulator worker is actually alive.
 */
export interface SimulatorControlState {
  paused: boolean;
  stepRequests: number;
  intervalMs: number;
  heartbeatAt: Date | null;
}

export const DEFAULT_SIMULATOR_CONTROL: SimulatorControlState = {
  paused: false,
  stepRequests: 0,
  intervalMs: 3000,
  heartbeatAt: null,
};

/** A worker heartbeat older than this is considered dead. */
export function simulatorHeartbeatStaleMs(intervalMs: number): number {
  return Math.max(15_000, intervalMs * 3);
}

export function isSimulatorHeartbeatFresh(
  control: Pick<SimulatorControlState, 'heartbeatAt' | 'intervalMs'> | null | undefined,
  now: number = Date.now(),
): boolean {
  if (!control?.heartbeatAt) return false;
  return now - control.heartbeatAt.getTime() <= simulatorHeartbeatStaleMs(control.intervalMs);
}

type Db = PrismaClient | Prisma.TransactionClient;

export async function readSimulatorControl(
  db: Db,
  id: string = DEMO_MATCH_ID,
): Promise<SimulatorControlState> {
  const row = await db.simulatorState.findUnique({ where: { id } });
  if (!row) return { ...DEFAULT_SIMULATOR_CONTROL };
  return {
    paused: row.paused,
    stepRequests: row.stepRequests,
    intervalMs: row.intervalMs,
    heartbeatAt: row.heartbeatAt,
  };
}

export async function setSimulatorPaused(
  db: Db,
  paused: boolean,
  id: string = DEMO_MATCH_ID,
): Promise<SimulatorControlState> {
  const row = await db.simulatorState.upsert({
    where: { id },
    update: { paused },
    create: { id, paused, intervalMs: DEFAULT_SIMULATOR_CONTROL.intervalMs },
  });
  return {
    paused: row.paused,
    stepRequests: row.stepRequests,
    intervalMs: row.intervalMs,
    heartbeatAt: row.heartbeatAt,
  };
}

/** Atomically requests one manual delivery from whichever worker owns the lock. */
export async function requestSimulatorStep(db: Db, id: string = DEMO_MATCH_ID): Promise<number> {
  const row = await db.simulatorState.upsert({
    where: { id },
    update: { stepRequests: { increment: 1 } },
    create: { id, stepRequests: 1, intervalMs: DEFAULT_SIMULATOR_CONTROL.intervalMs },
    select: { stepRequests: true },
  });
  return row.stepRequests;
}

/** Worker liveness heartbeat; also publishes the effective interval for API diagnostics. */
export async function recordSimulatorHeartbeat(
  db: Db,
  intervalMs: number,
  id: string = DEMO_MATCH_ID,
  now: Date = new Date(),
): Promise<void> {
  await db.simulatorState.upsert({
    where: { id },
    update: { heartbeatAt: now, intervalMs },
    create: { id, heartbeatAt: now, intervalMs },
  });
}

/** Clears the heartbeat on graceful shutdown so API instances report unavailable promptly. */
export async function clearSimulatorHeartbeat(db: Db, id: string = DEMO_MATCH_ID): Promise<void> {
  await db.simulatorState
    .updateMany({ where: { id }, data: { heartbeatAt: null } })
    .catch(() => undefined);
}
