import pino from 'pino';
import { getEnv } from './env.js';

let loggerInstance: pino.Logger | null = null;

export function getLogger(): pino.Logger {
  if (!loggerInstance) {
    const env = getEnv();
    loggerInstance = pino({
      level: env.LOG_LEVEL,
      redact: {
        paths: [
          'req.headers.authorization',
          'req.headers.cookie',
          'password',
          'passwordHash',
          'token',
          '*.password',
          '*.token',
        ],
        censor: '[redacted]',
      },
    });
  }
  return loggerInstance;
}

/** Creates a child logger for a module. */
export function createModuleLogger(name: string): pino.Logger {
  return getLogger().child({ module: name });
}
