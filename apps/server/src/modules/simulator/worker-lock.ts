import pg from 'pg';
import { createModuleLogger } from '../../config/logger.js';

const log = createModuleLogger('simulator-lock');

/**
 * PostgreSQL session-level advisory lock that ensures only one simulator
 * worker runs across all API instances.
 *
 * The lock is held on a dedicated connection (not a pooled one) for the
 * lifetime of the worker. PostgreSQL releases it automatically if the
 * connection drops, so a crashed worker can never block another instance.
 */
export class SimulatorWorkerLock {
  private client: pg.Client | null = null;
  private held = false;

  constructor(
    private readonly connectionString: string,
    private readonly lockKey: number,
  ) {}

  get isHeld(): boolean {
    return this.held;
  }

  /** Tries to acquire the lock. Returns true when this instance now owns it. */
  async acquire(): Promise<boolean> {
    if (this.held && this.client) return true;

    try {
      const client = new pg.Client({ connectionString: this.connectionString });
      client.on('error', (err: Error) => {
        log.warn({ err: err.message }, 'Simulator lock connection error — lock released');
        this.held = false;
        this.client = null;
      });
      client.on('end', () => {
        if (this.held) {
          log.warn('Simulator lock connection ended — lock released');
        }
        this.held = false;
        this.client = null;
      });
      await client.connect();
      const result = await client.query<{ locked: boolean }>(
        'SELECT pg_try_advisory_lock($1) AS locked',
        [this.lockKey],
      );
      const locked = result.rows[0]?.locked === true;
      if (locked) {
        this.client = client;
        this.held = true;
        log.info({ lockKey: this.lockKey }, 'Simulator worker lock acquired');
      } else {
        await client.end().catch(() => undefined);
        log.info(
          { lockKey: this.lockKey },
          'Simulator worker lock is held by another instance — standing by',
        );
      }
      return locked;
    } catch (err) {
      log.warn({ err: (err as Error).message }, 'Failed to acquire simulator worker lock');
      this.held = false;
      this.client = null;
      return false;
    }
  }

  /** Releases the lock and closes the dedicated connection. */
  async release(): Promise<void> {
    const client = this.client;
    const wasHeld = this.held;
    this.client = null;
    this.held = false;
    if (!client) return;
    try {
      if (wasHeld) {
        await client.query('SELECT pg_advisory_unlock($1)', [this.lockKey]);
        log.info({ lockKey: this.lockKey }, 'Simulator worker lock released');
      }
    } catch (err) {
      log.warn({ err: (err as Error).message }, 'Error while unlocking simulator worker lock');
    } finally {
      await client.end().catch(() => undefined);
    }
  }
}
