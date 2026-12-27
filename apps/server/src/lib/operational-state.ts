/**
 * Process-wide operational state reported by readiness diagnostics and the
 * admin overview: which background workers run in this process and the
 * push-delivery configuration. Kept in a tiny module to avoid circular
 * imports between `app.ts`, `server.ts` and route modules.
 */
export interface WorkerStatus {
  commentary: 'ok' | 'disabled';
  summary: 'ok' | 'disabled';
  notifications: 'ok' | 'disabled';
  predictions: 'ok' | 'disabled';
}

export interface OperationalState {
  workers: WorkerStatus;
}

export const DISABLED_WORKERS: WorkerStatus = {
  commentary: 'disabled',
  summary: 'disabled',
  notifications: 'disabled',
  predictions: 'disabled',
};

let state: OperationalState = { workers: DISABLED_WORKERS };

export function configureOperationalState(next: OperationalState): void {
  state = next;
}

export function getOperationalState(): OperationalState {
  return state;
}
