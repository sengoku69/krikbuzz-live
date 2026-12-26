import { WS_MAX_URL_LENGTH } from '@krikbuzz/shared';

export interface UpgradeValidationResult {
  ok: true;
  matchId: string;
  since: number;
}

export interface UpgradeValidationError {
  ok: false;
  code: string;
  message: string;
  /** WebSocket close code / HTTP status hint. */
  status: 400 | 403 | 404 | 414;
}

/**
 * Validates the WebSocket upgrade request URL:
 * `/ws?matchId=:id&since=:seq`.
 *
 * - `matchId` is required and must be a safe identifier.
 * - `since` is optional, defaults to 0, must be a non-negative integer.
 * - URL length is bounded.
 * - Origin must be in the configured allow-list when a browser sends one.
 */
export function validateUpgradeRequest(
  rawUrl: string | undefined,
  origin: string | undefined,
  allowedOrigins: string[],
): UpgradeValidationResult | UpgradeValidationError {
  if (!rawUrl) {
    return { ok: false, code: 'BAD_REQUEST', message: 'Missing request URL', status: 400 };
  }
  if (rawUrl.length > WS_MAX_URL_LENGTH) {
    return { ok: false, code: 'URI_TOO_LONG', message: 'Request URL is too long', status: 414 };
  }

  let url: URL;
  try {
    url = new URL(rawUrl, 'http://localhost');
  } catch {
    return { ok: false, code: 'BAD_REQUEST', message: 'Malformed request URL', status: 400 };
  }

  if (url.pathname !== '/ws') {
    return { ok: false, code: 'NOT_FOUND', message: 'Unknown WebSocket endpoint', status: 404 };
  }

  if (origin && !allowedOrigins.includes(origin)) {
    return { ok: false, code: 'FORBIDDEN', message: 'Origin not allowed', status: 403 };
  }

  const matchId = url.searchParams.get('matchId');
  if (!matchId || !/^[A-Za-z0-9_-]{1,64}$/.test(matchId)) {
    return {
      ok: false,
      code: 'BAD_REQUEST',
      message: 'matchId query parameter is required',
      status: 400,
    };
  }

  const sinceRaw = url.searchParams.get('since');
  let since = 0;
  if (sinceRaw !== null && sinceRaw !== '') {
    if (!/^\d+$/.test(sinceRaw)) {
      return {
        ok: false,
        code: 'BAD_REQUEST',
        message: 'since must be a non-negative integer',
        status: 400,
      };
    }
    const parsed = Number.parseInt(sinceRaw, 10);
    if (!Number.isSafeInteger(parsed)) {
      return { ok: false, code: 'BAD_REQUEST', message: 'since is too large', status: 400 };
    }
    since = parsed;
  }

  return { ok: true, matchId, since };
}
