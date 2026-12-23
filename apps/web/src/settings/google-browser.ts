import { googleBrowserToken } from '@openminutes/core';
import { Hono } from 'hono';

export function googleBrowserRoutes({
  secret,
  googleBrowserUrl,
  browserFetch = fetch,
}: {
  secret: string;
  googleBrowserUrl?: string;
  browserFetch?: typeof fetch;
}): Hono {
  const routes = new Hono();
  routes.on(['GET', 'POST', 'PUT', 'DELETE'], '/bot/google-browser', async (c) => {
    c.header('cache-control', 'no-store');
    if (!googleBrowserUrl) {
      return c.json(
        { error: 'Server browser is not configured. Set OPENMINUTES_BOT_BROWSER_URL.' },
        503,
      );
    }
    try {
      const response = await browserFetch(new URL('/google-browser', googleBrowserUrl), {
        method: c.req.method,
        headers: {
          authorization: `Bearer ${googleBrowserToken(secret)}`,
          'content-type': 'application/json',
        },
        ...(['PUT', 'DELETE'].includes(c.req.method) && { body: await c.req.text() }),
        signal: AbortSignal.timeout(45_000),
        redirect: 'error',
      });
      return new Response(response.body, {
        status: response.status,
        headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
      });
    } catch (error) {
      console.error('Bot browser service unavailable', error);
      return c.json(
        { error: 'Cannot reach the bot browser. Check that the bot service is running.' },
        502,
      );
    }
  });
  return routes;
}
