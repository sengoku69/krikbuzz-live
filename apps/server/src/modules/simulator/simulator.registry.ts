import type { PrismaClient } from '../../generated/prisma/client.js';
import type { SimulatorService } from './simulator.service.js';

/**
 * Process-wide registry so route handlers (and the admin overview) can reach
 * the simulator instance that `server.ts` started. In tests each test creates
 * its own SimulatorService and registers it explicitly.
 */
let current: SimulatorService | null = null;

export function setSimulatorService(service: SimulatorService | null): void {
  current = service;
}

export function getSimulatorService(): SimulatorService | null {
  return current;
}

export type { PrismaClient };
