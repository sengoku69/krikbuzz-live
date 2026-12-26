import { DEFAULT_SIMULATION_INTERVAL_MS, type SimulatorState } from '@krikbuzz/shared';

export interface SimulatorRuntime {
  /** This process currently owns the worker lock and is scheduling deliveries. */
  running: boolean;
  paused: boolean;
  intervalMs: number;
  lastBallAt: string | null;
  lastSequence: number;
}

const runtime: SimulatorRuntime = {
  running: false,
  paused: false,
  intervalMs: DEFAULT_SIMULATION_INTERVAL_MS,
  lastBallAt: null,
  lastSequence: 0,
};

export function getSimulatorRuntime(): Readonly<SimulatorRuntime> {
  return runtime;
}

export function updateSimulatorRuntime(patch: Partial<SimulatorRuntime>): void {
  Object.assign(runtime, patch);
}

export function resetSimulatorRuntime(): void {
  runtime.running = false;
  runtime.paused = false;
  runtime.lastBallAt = null;
  runtime.lastSequence = 0;
}

/**
 * Builds the public simulator state for a match. Combines this process's
 * worker status with the persisted last-ball information from the database so
 * every API instance reports the same last delivery even when it does not own
 * the worker lock.
 */
export function simulatorStateForMatch(match: {
  sequence: number;
  lastBallAt: Date | null;
}): SimulatorState {
  return {
    running: runtime.running,
    paused: runtime.paused,
    intervalMs: runtime.intervalMs,
    lastBallAt: match.lastBallAt?.toISOString() ?? runtime.lastBallAt,
    lastSequence: match.sequence,
  };
}
