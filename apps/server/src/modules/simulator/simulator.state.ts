import { DEFAULT_SIMULATION_INTERVAL_MS, type SimulatorState } from '@krikbuzz/shared';
import { isSimulatorHeartbeatFresh, type SimulatorControlState } from './simulator.control.js';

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
 * Builds the public simulator state for a match.
 *
 * When this process owns the simulator (single-process deployment or the
 * standalone worker), its in-process runtime is authoritative. On API
 * instances without a local worker, the persisted control row + fresh worker
 * heartbeat describe the simulator running in the dedicated worker service.
 */
export function simulatorStateForMatch(
  match: {
    sequence: number;
    lastBallAt: Date | null;
  },
  control?: SimulatorControlState | null,
): SimulatorState {
  const localRunning = runtime.running;
  const remoteRunning = !localRunning && isSimulatorHeartbeatFresh(control);
  const paused = localRunning ? runtime.paused : (control?.paused ?? runtime.paused);
  const intervalMs = localRunning
    ? runtime.intervalMs
    : (control?.intervalMs ?? runtime.intervalMs);
  return {
    running: localRunning || remoteRunning,
    paused,
    intervalMs,
    lastBallAt: match.lastBallAt?.toISOString() ?? runtime.lastBallAt,
    lastSequence: match.sequence,
  };
}
