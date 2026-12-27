import express, { type Express } from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import pinoHttp from 'pino-http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { getEnv, type Env } from './config/env.js';
import { getLogger } from './config/logger.js';
import { attachUser } from './middleware/auth.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { apiRateLimiter } from './middleware/rateLimit.js';
import { healthRouter } from './modules/health/health.routes.js';
import { readyRouter } from './modules/health/ready.routes.js';
import { authRouter } from './modules/auth/auth.routes.js';
import { matchesRouter } from './modules/matches/matches.routes.js';
import { liveMatchRouter } from './modules/matches/live.routes.js';
import { predictionsRouter } from './modules/predictions/predictions.routes.js';
import { leaderboardRouter } from './modules/leaderboard/leaderboard.routes.js';
import { chatRouter } from './modules/chat/chat.routes.js';
import { askRouter } from './modules/ask-match/ask.routes.js';
import { commentaryRouter } from './modules/ai-commentary/commentary.routes.js';
import { configureAI } from './modules/ai/ai.registry.js';
import { configureRedisCommands } from './lib/redis-commands.js';
import { adminRouter } from './modules/admin/admin.routes.js';

/** Builds the Express app. Exported separately from the HTTP server for testing. */
export function createApp(env: Env = getEnv()): Express {
  // Configure process-wide AI provider + Redis command connection for this app.
  configureAI(env);
  configureRedisCommands(env.REDIS_URL || 'redis://localhost:6379');

  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    }),
  );

  app.use(
    cors({
      origin(origin, callback) {
        // Allow non-browser clients (no Origin header) and configured origins.
        if (!origin || env.CORS_ORIGINS.includes(origin)) return callback(null, true);
        callback(null, false);
      },
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization'],
    }),
  );

  app.use(cookieParser());
  app.use(express.json({ limit: '100kb' }));
  app.use(attachUser);

  if (env.NODE_ENV !== 'test') {
    const logger = getLogger();
    app.use(
      pinoHttp({
        logger,
        autoLogging: { ignore: (req: IncomingMessage) => req.url === '/api/health' },
        customProps: (req: IncomingMessage) => ({
          method: req.method,
          url: req.url,
        }),
      }),
    );
  }

  app.use('/api', apiRateLimiter);
  app.use('/api/health/ready', readyRouter);
  app.use('/api/health', healthRouter);
  app.use('/api/auth', authRouter);
  // Live match routes (balls + admin simulate) are mounted before the generic
  // match routes so their path patterns take precedence.
  app.use('/api/matches', liveMatchRouter);
  app.use('/api/matches', predictionsRouter);
  app.use('/api/matches', leaderboardRouter);
  app.use('/api/matches', chatRouter);
  app.use('/api/matches', askRouter);
  app.use('/api/matches', commentaryRouter);
  app.use('/api/matches', matchesRouter);
  app.use('/api/admin', adminRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

export type { ServerResponse };
