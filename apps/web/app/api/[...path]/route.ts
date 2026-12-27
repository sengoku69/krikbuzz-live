import { NextResponse, type NextRequest } from 'next/server';

/**
 * Runtime proxy for `/api/*` to the Express API.
 *
 * Next.js rewrites from `next.config.ts` are evaluated at build time, so an
 * image built with `BACKEND_URL=http://api:4000` would keep that Docker Compose
 * hostname forever. This route handler reads `BACKEND_URL` at request time, so
 * the same web image works on any platform (e.g. Railway private networking).
 */
export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

function backendBaseUrl(): string {
  return (process.env.BACKEND_URL || 'http://localhost:4000').replace(/\/+$/, '');
}

async function proxy(req: NextRequest, ctx: { params: Promise<{ path: string[] }> }) {
  const { path } = await ctx.params;
  const target = new URL(req.nextUrl.pathname + req.nextUrl.search, backendBaseUrl());
  void path;

  const headers = new Headers(req.headers);
  headers.delete('host');
  headers.delete('connection');
  headers.delete('content-length');

  const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
  let response: Response;
  try {
    response = await fetch(target, {
      method: req.method,
      headers,
      body: hasBody ? await req.arrayBuffer() : undefined,
      redirect: 'manual',
      cache: 'no-store',
    });
  } catch {
    return NextResponse.json(
      {
        error: {
          code: 'BACKEND_UNAVAILABLE',
          message: 'The Krikbuzz API is temporarily unavailable. Please try again shortly.',
        },
      },
      { status: 502 },
    );
  }

  const responseHeaders = new Headers(response.headers);
  // fetch() transparently decompresses the body; drop encoding/length headers
  // so the client receives a consistent response.
  responseHeaders.delete('content-encoding');
  responseHeaders.delete('content-length');
  responseHeaders.delete('transfer-encoding');
  responseHeaders.delete('connection');

  const setCookies =
    typeof response.headers.getSetCookie === 'function' ? response.headers.getSetCookie() : [];
  if (setCookies.length > 0) {
    responseHeaders.delete('set-cookie');
    for (const cookie of setCookies) responseHeaders.append('set-cookie', cookie);
  }

  return new NextResponse(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers: responseHeaders,
  });
}

export const GET = proxy;
export const POST = proxy;
export const PUT = proxy;
export const PATCH = proxy;
export const DELETE = proxy;
export const OPTIONS = proxy;
export const HEAD = proxy;
