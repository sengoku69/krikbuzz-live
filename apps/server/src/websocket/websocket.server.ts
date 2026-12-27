import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { randomUUID } from 'node:crypto';
import { WebSocketServer, type WebSocket } from 'ws';
import {
  WS_HEARTBEAT_INTERVAL_MS,
  WS_HEARTBEAT_TIMEOUT_MS,
  WS_MAX_CLIENT_MESSAGES_PER_MINUTE,
  type BallFeedSocketEvent,
} from '@krikbuzz/shared';
import { createModuleLogger } from '../config/logger.js';
import { incCounter } from '../lib/metrics.js';
import { BallFeedHub } from './websocket.registry.js';
import { validateUpgradeRequest } from './websocket.validation.js';
import { errorEvent, parseClientMessage, pongEvent, serialize } from './websocket.protocol.js';
import type { BallFeedClient, HubOptions } from './websocket.types.js';

const log = createModuleLogger('websocket');

export interface BallFeedServerOptions extends HubOptions {
  /** Browser origins allowed to open a WebSocket (non-browser clients send no Origin). */
  allowedOrigins: string[];
}

/**
 * Attaches the native WebSocket ball feed to an existing HTTP server at
 * `/ws?matchId=:id&since=:seq`.
 *
 * The endpoint is a read-only ball delivery channel: clients cannot submit
 * simulator commands or modify match data over the socket.
 */
export class BallFeedServer {
  readonly hub: BallFeedHub;
  private readonly wss: WebSocketServer;
  private readonly options: BallFeedServerOptions;
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private closed = false;

  constructor(httpServer: Server, options: BallFeedServerOptions) {
    this.options = options;
    this.hub = new BallFeedHub(options);
    this.wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 });
    httpServer.on('upgrade', (request, socket, head) => this.onUpgrade(request, socket, head));
  }

  async start(): Promise<void> {
    await this.hub.start();
    const interval = this.options.heartbeatIntervalMs ?? WS_HEARTBEAT_INTERVAL_MS;
    this.heartbeatTimer = setInterval(() => {
      this.hub.heartbeatSweep(WS_HEARTBEAT_TIMEOUT_MS);
    }, interval);
    this.heartbeatTimer.unref?.();
    log.info(
      { path: '/ws', heartbeatIntervalMs: interval },
      'WebSocket ball feed server attached at /ws?matchId=:id&since=:seq',
    );
  }

  private rejectUpgrade(socket: Duplex, status: number, code: string, message: string): void {
    const body = JSON.stringify({ error: { code, message } });
    const statusText =
      status === 400
        ? 'Bad Request'
        : status === 403
          ? 'Forbidden'
          : status === 404
            ? 'Not Found'
            : 'URI Too Long';
    try {
      socket.write(
        `HTTP/1.1 ${status} ${statusText}\r\nConnection: close\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`,
      );
    } catch {
      // ignore
    }
    socket.destroy();
  }

  private onUpgrade(request: IncomingMessage, socket: Duplex, head: Buffer): void {
    const result = validateUpgradeRequest(
      request.url,
      request.headers.origin,
      this.options.allowedOrigins,
    );
    if (!result.ok) {
      incCounter('krikbuzz_ws_upgrade_rejections_total', 'Rejected WebSocket upgrades', {
        code: result.code,
      });
      log.info({ code: result.code, status: result.status }, 'Rejected WebSocket upgrade');
      this.rejectUpgrade(socket, result.status, result.code, result.message);
      return;
    }

    // Unknown matches are rejected before the handshake completes.
    void this.options.replay
      .matchExists(result.matchId)
      .then((exists) => {
        if (!exists) {
          this.rejectUpgrade(socket, 404, 'NOT_FOUND', `Match "${result.matchId}" not found`);
          return;
        }
        this.wss.handleUpgrade(request, socket, head, (ws) => {
          this.onConnection(ws, request, result);
        });
      })
      .catch(() => {
        this.rejectUpgrade(socket, 404, 'NOT_FOUND', 'Unable to verify match');
      });
  }

  private onConnection(
    ws: WebSocket,
    _request: IncomingMessage,
    params: { matchId: string; since: number },
  ): void {
    const { matchId, since } = params;

    const client: BallFeedClient = {
      id: randomUUID(),
      ws,
      matchId,
      since,
      lastSentSeq: since,
      state: 'syncing',
      buffer: [],
      isAlive: true,
      messageTimes: [],
      connectedAt: Date.now(),
      deliveredCount: 0,
      chain: Promise.resolve(),
      syncing: false,
    };

    log.info({ clientId: client.id, matchId, since }, 'WebSocket client connected');
    this.hub.addClient(client);

    ws.on('pong', () => {
      client.isAlive = true;
    });
    ws.on('message', (data: Buffer | ArrayBuffer | Buffer[]) => {
      this.onClientMessage(client, data);
    });
    ws.on('close', (code: number) => {
      log.info(
        { clientId: client.id, matchId, code, delivered: client.deliveredCount },
        'WebSocket client disconnected',
      );
      this.hub.removeClient(client);
    });
    ws.on('error', (err: Error) => {
      log.debug({ clientId: client.id, err: err.message }, 'WebSocket client error');
      this.hub.removeClient(client);
    });
  }

  private onClientMessage(client: BallFeedClient, data: Buffer | ArrayBuffer | Buffer[]): void {
    const now = Date.now();
    client.messageTimes = client.messageTimes.filter((t) => now - t < 60_000);
    if (client.messageTimes.length >= WS_MAX_CLIENT_MESSAGES_PER_MINUTE) {
      this.send(client, errorEvent('RATE_LIMITED', 'Too many messages'));
      return;
    }
    client.messageTimes.push(now);

    const text = Buffer.isBuffer(data) ? data.toString('utf8') : String(data);
    const parsed = parseClientMessage(text);
    if (parsed.type === 'client_pong') {
      client.isAlive = true;
      return;
    }
    if (parsed.type === 'ping') {
      this.send(client, pongEvent());
      return;
    }
    // The ball feed is read-only; any other message is rejected with an error.
    this.send(client, errorEvent('READ_ONLY', 'The ball feed is read-only'));
  }

  private send(client: BallFeedClient, message: BallFeedSocketEvent): void {
    if (client.state === 'closed' || client.ws.readyState !== client.ws.OPEN) return;
    try {
      client.ws.send(serialize(message));
    } catch {
      // ignore
    }
  }

  /** Gracefully closes all connections and the WebSocket server. */
  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    this.hub.closeAll();
    await new Promise<void>((resolve) => {
      this.wss.close(() => resolve());
    });
  }
}
