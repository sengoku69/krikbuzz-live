import type { BallEvent, SimulateAction, SimulateResponse } from '@krikbuzz/shared';
import { DEMO_MATCH_ID } from '@krikbuzz/shared';
import type { PrismaClient } from '../../generated/prisma/client.js';
import { createModuleLogger } from '../../config/logger.js';
import { NotFoundError, ServiceUnavailableError } from '../../utils/errors.js';
import { toBallEvent } from './delivery.service.js';
import {
  isSimulatorHeartbeatFresh,
  readSimulatorControl,
  requestSimulatorStep,
  setSimulatorPaused,
} from './simulator.control.js';
import { simulatorStateForMatch } from './simulator.state.js';

const log = createModuleLogger('simulator-remote');

const STEP_WAIT_MS = 4000;
const STEP_POLL_MS = 100;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * ADMIN simulator actions for API instances that do not host the simulator
 * process (the split production topology: API + dedicated worker). Commands are
 * written to the shared `SimulatorState` row, which the worker polls; the
 * worker's fresh heartbeat tells API instances whether a simulator is alive.
 */
export async function executeRemoteSimulatorAction(
  prisma: PrismaClient,
  matchId: string,
  action: SimulateAction,
): Promise<SimulateResponse> {
  if (matchId !== DEMO_MATCH_ID) {
    const exists = await prisma.match.findUnique({ where: { id: matchId }, select: { id: true } });
    if (!exists) throw new NotFoundError(`Match "${matchId}" not found`);
    throw new NotFoundError(`Simulation is only available for the demo match ("${DEMO_MATCH_ID}")`);
  }

  const match = await prisma.match.findUnique({
    where: { id: matchId },
    select: { sequence: true, lastBallAt: true },
  });
  if (!match) throw new NotFoundError(`Match "${matchId}" not found`);

  const control = await readSimulatorControl(prisma);
  const running = isSimulatorHeartbeatFresh(control);
  if (!running) {
    throw new ServiceUnavailableError('Simulator worker is not running');
  }

  const status = async (): Promise<SimulateResponse> => {
    const latest = await prisma.match.findUniqueOrThrow({
      where: { id: matchId },
      select: { sequence: true, lastBallAt: true },
    });
    const latestControl = await readSimulatorControl(prisma);
    return {
      matchId,
      action: 'status',
      simulator: simulatorStateForMatch(latest, latestControl),
      ball: null,
    };
  };

  if (action === 'status') return status();

  if (action === 'pause') {
    await setSimulatorPaused(prisma, true);
    return { ...(await status()), action: 'pause' };
  }

  const before = match.sequence;
  if (action === 'resume') {
    await setSimulatorPaused(prisma, false);
    // Resuming produces one delivery promptly, mirroring the in-process path.
    await requestSimulatorStep(prisma);
  } else {
    await requestSimulatorStep(prisma);
  }

  // Wait briefly for the worker to execute the requested delivery.
  let ball: BallEvent | null = null;
  const deadline = Date.now() + STEP_WAIT_MS;
  while (Date.now() < deadline) {
    const latest = await prisma.match.findUnique({
      where: { id: matchId },
      select: { sequence: true },
    });
    if (latest && latest.sequence > before) {
      const row = await prisma.ball.findUnique({
        where: { matchId_sequence: { matchId, sequence: latest.sequence } },
      });
      if (row) ball = toBallEvent(row);
      break;
    }
    await sleep(STEP_POLL_MS);
  }
  if (!ball) {
    log.warn({ action, matchId }, 'Timed out waiting for remote simulator step');
  }
  return { ...(await status()), action, ball };
}
