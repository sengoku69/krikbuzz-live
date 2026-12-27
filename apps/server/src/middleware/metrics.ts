import type { NextFunction, Request, Response } from 'express';
import { incCounter, observeSeconds } from '../lib/metrics.js';

/**
 * Derives a low-cardinality route label from the matched Express route, e.g.
 * `/api/matches/:id/balls`. Unmatched requests collapse to `unmatched` so a
 * scanner probing random URLs cannot explode label cardinality.
 *
 * Must be called while the matched router is still active (`req.baseUrl` and
 * `req.route` are restored by Express once the router returns).
 */
function routeLabel(req: Request): string {
  const route = req.route as { path?: string } | undefined;
  if (route?.path) {
    const base = req.baseUrl || '';
    const full = `${base}${route.path === '/' ? '' : route.path}`;
    return full || '/';
  }
  return 'unmatched';
}

/** Records request count, latency histogram and error counters per route. */
export function metricsMiddleware(req: Request, res: Response, next: NextFunction): void {
  if (req.path === '/api/metrics') {
    next();
    return;
  }
  const startedAt = process.hrtime.bigint();
  let route: string | null = null;

  // Capture the matched route at writeHead time, while the route handler is
  // still executing inside its router (baseUrl is reset afterwards).
  const originalWriteHead = res.writeHead.bind(res) as (...args: unknown[]) => Response;
  res.writeHead = ((...args: unknown[]) => {
    if (route === null) route = routeLabel(req);
    return originalWriteHead(...args);
  }) as typeof res.writeHead;

  res.on('finish', () => {
    const seconds = Number(process.hrtime.bigint() - startedAt) / 1e9;
    const label = route ?? routeLabel(req);
    const method = req.method;
    const status = res.statusCode;
    const statusClass = `${Math.floor(status / 100)}xx`;
    incCounter('krikbuzz_http_requests_total', 'Total HTTP requests handled', {
      method,
      route: label,
      status: statusClass,
    });
    observeSeconds('krikbuzz_http_request_duration_seconds', 'HTTP request latency', seconds, {
      method,
      route: label,
    });
    if (status >= 500) {
      incCounter('krikbuzz_http_errors_total', 'HTTP responses with status >= 500', {
        route: label,
        status: statusClass,
      });
    }
  });
  next();
}
