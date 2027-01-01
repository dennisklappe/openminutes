import { googleBrowserToken } from '@openminutes/core';
import { Hono } from 'hono';
import { describe, expect, it, vi } from 'vitest';
import { googleBrowserRoutes, meetBrowserRoutes } from './google-browser.js';

describe('Google browser proxy', () => {
  it('forwards commands with server authentication and disables caching', async () => {
    const browserFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValue(Response.json({ status: 'active', image: 'jpeg' }));
    const app = new Hono().route(
      '/',
      googleBrowserRoutes({
        secret: 'test-secret',
        googleBrowserUrl: 'http://bot:3001',
        browserFetch,
      }),
    );
    const body = JSON.stringify({ id: 'browser-id', input: { type: 'key', key: 'Enter' } });
    const response = await app.request('/bot/google-browser', { method: 'PUT', body });
    expect(browserFetch).toHaveBeenCalledWith(
      new URL('http://bot:3001/google-browser'),
      expect.objectContaining({
        method: 'PUT',
        body,
        redirect: 'error',
        headers: {
          authorization: `Bearer ${googleBrowserToken('test-secret')}`,
          'content-type': 'application/json',
        },
      }),
    );
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({ status: 'active', image: 'jpeg' });
  });

  it('reports missing configuration and unavailable bot services', async () => {
    const app = new Hono().route('/', googleBrowserRoutes({ secret: 'secret' }));
    expect((await app.request('/bot/google-browser')).status).toBe(503);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const unavailable = new Hono().route(
        '/',
        googleBrowserRoutes({
          secret: 'secret',
          googleBrowserUrl: 'http://bot:3001',
          browserFetch: vi.fn<typeof fetch>().mockRejectedValue(new Error('connection refused')),
        }),
      );
      const response = await unavailable.request('/bot/google-browser');
      expect(response.status).toBe(502);
      const body: unknown = await response.json();
      expect(body).toEqual({
        error: 'Cannot reach the bot browser. Check that the bot service is running.',
      });
    } finally {
      vi.restoreAllMocks();
    }
  });

  it('proxies only a valid meeting ID to its isolated bot browser', async () => {
    const browserFetch = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ image: 'jpeg' }));
    const app = new Hono().route(
      '/',
      meetBrowserRoutes({
        secret: 'test-secret',
        googleBrowserUrl: 'http://bot:3001',
        browserFetch,
      }),
    );
    const id = '00000000-0000-4000-8000-000000000001';
    const body = JSON.stringify({ id, action: 'pause' });
    const response = await app.request(`/${id}/meet-browser`, { method: 'POST', body });
    expect(browserFetch).toHaveBeenCalledWith(
      new URL(`http://bot:3001/meet-browser/${id}`),
      expect.objectContaining({
        method: 'POST',
        body,
        redirect: 'error',
        headers: {
          authorization: `Bearer ${googleBrowserToken('test-secret')}`,
          'content-type': 'application/json',
        },
      }),
    );
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect((await app.request('/invalid/meet-browser')).status).toBe(400);
    expect(browserFetch).toHaveBeenCalledTimes(1);
  });
});
