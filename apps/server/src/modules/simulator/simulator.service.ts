import type { BallEvent, DeliveryInput, SimulateAction, SimulateResponse } from '@krikbuzz/shared';
import { DEMO_MATCH_ID, MIN_SIMULATION_INTERVAL_MS } from '@krikbuzz/shared';
import type { PrismaClient } from '../../generated/prisma/client.js';
import type { Env } from '../../config/env.js';
import { createModuleLogger } from '../../config/logger.js';
import { BadRequestError, NotFoundError } from '../../utils/errors.js';
import { ensureDemoData } from './demo-data.js';
import { generateDelivery, mulberry32, randomSeed } from './generator.js';
import { processDelivery, startMatchIfNeeded } from './delivery.service.js';
import {
  DEFAULT_SIMULATOR_CONTROL,
  clearSimulatorHeartbeat,
  readSimulatorControl,
  recordSimulatorHeartbeat,
  setSimulatorPaused,
  type SimulatorControlState,
} from './simulator.control.js';
import {
  getSimulatorRuntime,
  resetSimulatorRuntime,
  simulatorStateForMatch,
  updateSimulatorRuntime,
} from './simulator.state.js';
import { SimulatorWorkerLock } from './worker-lock.js';

const log = createModuleLogger('simulator');

export interface SimulatorServiceOptions {
  prisma: PrismaClient;
  databaseUrl: string;
  intervalMs: number;
  lockKey: number;
  /** Injectable delivery generator for deterministic tests. */
  generate?: () => DeliveryInput;
  /** Injectable clock for tests. */
  now?: () => Date;
  /** Lower bound for the interval (tests use a smaller value than production). */
  minIntervalMs?: number;
}

export class SimulatorService {
  private readonly prisma: PrismaClient;
  private readonly lock: SimulatorWorkerLock;
  private readonly intervalMs: number;
  private readonly generate: () => DeliveryInput;
  private readonly now: () => Date;

  private timer: NodeJS.Timeout | null = null;
  private retryTimer: NodeJS.Timeout | null = null;
  private lockWatchTimer: NodeJS.Timeout | null = null;
  private controlTimer: NodeJS.Timeout | null = null;
  private controlBusy = false;
  private lastStepRequests = 0;
  private lastHeartbeatAt = 0;
  /** Tail of the delivery pipeline: serialises auto deliveries and manual steps. */
  private pipeline: Promise<unknown> = Promise.resolve();
  private stopped = true;
  private starting: Promise<void> | null = null;

  /** How often the leader mirrors the shared control row (pause / step / heartbeat). */
  private readonly controlPollMs = 500;
  private readonly heartbeatEveryMs = 5000;

  constructor(options: SimulatorServiceOptions) {
    this.prisma = options.prisma;
    this.intervalMs = Math.max(
      options.minIntervalMs ?? MIN_SIMULATION_INTERVAL_MS,
      options.intervalMs,
    );
    this.lock = new SimulatorWorkerLock(options.databaseUrl, options.lockKey);
    this.now = options.now ?? (() => new Date());
    this.generate =
      options.generate ??
      (() => generateDelivery(mulberry32(randomSeed()), { chooseDismissed: () => 'STRIKER' }));
  }

  get isStopped(): boolean {
    return this.stopped;
  }

  /** Starts the worker. Idempotent. Acquires the PostgreSQL worker lock. */
  async start(): Promise<void> {
    if (!this.stopped) return;
    if (this.starting) return this.starting;
    this.starting = this.doStart().finally(() => {
      this.starting = null;
    });
    return this.starting;
  }

  private async doStart(): Promise<void> {
    this.stopped = false;
    updateSimulatorRuntime({ intervalMs: this.intervalMs });

    const acquired = await this.lock.acquire();
    if (!acquired) {
      // Another instance owns the worker; watch for the lock becoming free.
      this.scheduleLockWatch();
      return;
    }

    await this.becomeLeader();
  }

  /**
   * Runs once this process owns the advisory lock: prepares demo data,
   * mirrors the persisted pause flag, starts the control loop and schedules
   * automatic deliveries when not paused.
   */
  private async becomeLeader(): Promise<void> {
    try {
      await ensureDemoData(this.prisma);
      // Create the first cycle/innings before the first delivery so fans can
      // predict over 1 in the pre-first-ball window.
      await startMatchIfNeeded(this.prisma, DEMO_MATCH_ID, this.now());
    } catch (err) {
      log.error({ err: (err as Error).message }, 'Failed to prepare demo match data');
    }

    let control: SimulatorControlState = { ...DEFAULT_SIMULATOR_CONTROL };
    try {
      control = await readSimulatorControl(this.prisma);
    } catch (err) {
      log.warn({ err: (err as Error).message }, 'Failed to read simulator control state');
    }
    this.lastStepRequests = control.stepRequests;
    this.lastHeartbeatAt = 0;
    updateSimulatorRuntime({
      running: true,
      paused: control.paused,
      intervalMs: this.intervalMs,
    });
    await this.writeHeartbeat();
    this.startControlLoop();
    log.info(
      { intervalMs: this.intervalMs, matchId: DEMO_MATCH_ID, paused: control.paused },
      'Simulator worker started — demo match will produce a delivery every interval',
    );
    if (!control.paused) this.scheduleNext(this.intervalMs);
  }

  /** Polls the shared control row so admin actions from any API instance take effect. */
  private startControlLoop(): void {
    if (this.controlTimer || this.stopped) return;
    this.controlTimer = setInterval(() => {
      void this.pollControl();
    }, this.controlPollMs);
    this.controlTimer.unref?.();
  }

  private async writeHeartbeat(): Promise<void> {
    this.lastHeartbeatAt = Date.now();
    try {
      await recordSimulatorHeartbeat(this.prisma, this.intervalMs);
    } catch (err) {
      log.warn({ err: (err as Error).message }, 'Failed to write simulator heartbeat');
    }
  }

  private async pollControl(): Promise<void> {
    if (this.stopped || this.controlBusy) return;
    this.controlBusy = true;
    try {
      const control = await readSimulatorControl(this.prisma);
      const runtime = getSimulatorRuntime();

      if (control.paused !== runtime.paused) {
        updateSimulatorRuntime({ paused: control.paused });
        if (control.paused) {
          this.clearTimers();
          log.info('Simulator paused via shared control state');
        } else if (!this.timer && !this.retryTimer) {
          this.scheduleNext(this.intervalMs);
          log.info('Simulator resumed via shared control state');
        }
      }

      const pendingSteps = Math.max(0, control.stepRequests - this.lastStepRequests);
      if (pendingSteps > 0) {
        this.lastStepRequests = control.stepRequests;
        this.clearTimers();
        // Bounded so a runaway counter can never stall the worker in a loop.
        for (let i = 0; i < Math.min(pendingSteps, 10); i += 1) {
          try {
            const ball = await this.enqueue(() => this.processOne());
            updateSimulatorRuntime({
              lastBallAt: ball.createdAt,
              lastSequence: ball.sequence,
            });
          } catch (err) {
            log.error({ err: (err as Error).message }, 'Requested manual simulator step failed');
            break;
          }
        }
        if (!this.stopped && !getSimulatorRuntime().paused) {
          this.scheduleNext(this.intervalMs);
        }
      }

      if (Date.now() - this.lastHeartbeatAt >= this.heartbeatEveryMs) {
        await this.writeHeartbeat();
      }
    } catch (err) {
      log.warn({ err: (err as Error).message }, 'Simulator control poll failed');
    } finally {
      this.controlBusy = false;
    }
  }

  private scheduleLockWatch(): void {
    if (this.lockWatchTimer || this.stopped) return;
    this.lockWatchTimer = setInterval(
      () => {
        void (async () => {
          if (this.stopped) return;
          if (await this.lock.acquire()) {
            if (this.lockWatchTimer) clearInterval(this.lockWatchTimer);
            this.lockWatchTimer = null;
            log.info(
              { intervalMs: this.intervalMs },
              'Simulator worker took over after previous owner stopped',
            );
            await this.becomeLeader();
          }
        })();
      },
      Math.max(1000, this.intervalMs),
    );
    this.lockWatchTimer.unref?.();
  }

  private clearTimers(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
  }

  /** Schedules the next automatic delivery after `delayMs`. Never overlaps. */
  private scheduleNext(delayMs: number): void {
    if (this.stopped) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(
      () => {
        this.timer = null;
        void this.autoDelivery();
      },
      Math.max(0, delayMs),
    );
    this.timer.unref?.();
  }

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.pipeline.then(fn, fn);
    this.pipeline = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  /**
   * Automatic delivery. Runs one delivery through the shared pipeline and
   * schedules the next one only after processing completes — so a slow
   * database can never cause overlapping deliveries or catch-up bursts.
   */
  private async autoDelivery(): Promise<void> {
    if (this.stopped) return;
    if (getSimulatorRuntime().paused) return;

    try {
      const ball = await this.enqueue(() => this.processOne());
      updateSimulatorRuntime({
        lastBallAt: ball.createdAt,
        lastSequence: ball.sequence,
      });
      if (ball.sequence % 10 === 0) {
        log.debug({ seq: ball.sequence, cycle: ball.cycleNumber }, 'Simulator delivered ball');
      }
    } catch (err) {
      const message = (err as Error).message;
      log.error({ err: message, action: 'retry' }, 'Simulator delivery failed — will retry');
      if (!this.stopped && !getSimulatorRuntime().paused) {
        this.retryTimer = setTimeout(() => {
          this.retryTimer = null;
          void this.autoDelivery();
        }, this.intervalMs);
        this.retryTimer.unref?.();
      }
      return;
    }

    if (!this.stopped && !getSimulatorRuntime().paused) {
      this.scheduleNext(this.intervalMs);
    }
  }

  private async processOne(): Promise<BallEvent> {
    const match = await this.prisma.match.findUnique({
      where: { id: DEMO_MATCH_ID },
      select: { id: true },
    });
    if (!match) {
      await ensureDemoData(this.prisma);
    }
    const delivery = this.generate();
    return processDelivery(this.prisma, {
      matchId: DEMO_MATCH_ID,
      delivery,
      now: this.now(),
    });
  }

  /** Produces one delivery immediately (manual step). Shares the pipeline. */
  async step(): Promise<BallEvent> {
    if (this.stopped) {
      throw new BadRequestError('Simulator worker is not running');
    }
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    const ball = await this.enqueue(() => this.processOne());
    updateSimulatorRuntime({ lastBallAt: ball.createdAt, lastSequence: ball.sequence });
    if (!this.stopped && !getSimulatorRuntime().paused) {
      this.scheduleNext(this.intervalMs);
    }
    return ball;
  }

  /** Pauses automatic delivery (in-process) and persists the shared pause flag. */
  async pause(): Promise<void> {
    const runtime = getSimulatorRuntime();
    if (runtime.paused) return;
    try {
      await setSimulatorPaused(this.prisma, true);
    } catch (err) {
      log.warn({ err: (err as Error).message }, 'Failed to persist simulator pause');
    }
    updateSimulatorRuntime({ paused: true });
    this.clearTimers();
    log.info('Simulator paused by admin');
  }

  /** Resumes automatic delivery and produces a delivery promptly. */
  async resume(): Promise<BallEvent | null> {
    const runtime = getSimulatorRuntime();
    if (this.stopped) throw new BadRequestError('Simulator worker is not running');
    if (!runtime.paused) return null;
    try {
      await setSimulatorPaused(this.prisma, false);
    } catch (err) {
      log.warn({ err: (err as Error).message }, 'Failed to persist simulator resume');
    }
    updateSimulatorRuntime({ paused: false });
    log.info('Simulator resumed by admin');
    // Deliver one ball immediately so the resume is observable, then continue
    // on the normal interval.
    return this.step();
  }

  async status(matchId: string = DEMO_MATCH_ID): Promise<SimulateResponse> {
    const match = await this.prisma.match.findUnique({
      where: { id: matchId },
      select: { sequence: true, lastBallAt: true },
    });
    if (!match) throw new NotFoundError(`Match "${matchId}" not found`);
    let control: SimulatorControlState | null = null;
    try {
      control = await readSimulatorControl(this.prisma);
    } catch {
      // status must still answer from in-process runtime
    }
    return {
      matchId,
      action: 'status',
      simulator: simulatorStateForMatch(match, control),
      ball: null,
    };
  }

  async execute(matchId: string, action: SimulateAction): Promise<SimulateResponse> {
    if (matchId !== DEMO_MATCH_ID) {
      const exists = await this.prisma.match.findUnique({
        where: { id: matchId },
        select: { id: true },
      });
      if (!exists) throw new NotFoundError(`Match "${matchId}" not found`);
      throw new NotFoundError(
        `Simulation is only available for the demo match ("${DEMO_MATCH_ID}")`,
      );
    }
    if (action === 'status') return this.status(matchId);
    if (action === 'pause') {
      await this.pause();
      return this.status(matchId);
    }
    if (action === 'resume') {
      const ball = await this.resume();
      const status = await this.status(matchId);
      return { ...status, action: 'resume', ball };
    }
    // step
    const ball = await this.step();
    const status = await this.status(matchId);
    return { ...status, action: 'step', ball };
  }

  /** Graceful shutdown: stop timers, release the worker lock. */
  async stop(): Promise<void> {
    if (this.stopped) return;
    this.stopped = true;
    this.clearTimers();
    if (this.controlTimer) {
      clearInterval(this.controlTimer);
      this.controlTimer = null;
    }
    if (this.lockWatchTimer) {
      clearInterval(this.lockWatchTimer);
      this.lockWatchTimer = null;
    }
    try {
      await this.pipeline;
    } catch {
      // Pipeline errors are already logged.
    }
    await this.lock.release();
    await clearSimulatorHeartbeat(this.prisma);
    updateSimulatorRuntime({ running: false });
    resetSimulatorRuntime();
    log.info('Simulator worker stopped');
  }
}

/** Creates the default simulator service from validated environment config. */
export function createSimulatorService(prisma: PrismaClient, env: Env): SimulatorService {
  return new SimulatorService({
    prisma,
    databaseUrl: env.DATABASE_URL,
    intervalMs: env.SIMULATION_INTERVAL_MS,
    lockKey: env.SIMULATOR_LOCK_KEY,
  });
}
