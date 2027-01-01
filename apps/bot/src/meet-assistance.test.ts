import type { Database } from '@openminutes/db';
import { MeetJoinResumed } from '@openminutes/platforms';
import type { Page } from 'playwright-core';
import { once } from 'node:events';
import { googleBrowserToken } from '@openminutes/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MeetAssistance, MeetAssistanceRegistry } from './meet-assistance.js';
import { googleBrowserServer } from './google-browser-server.js';
import type { GoogleBrowserLogin } from './google-browser-login.js';

function setup() {
  const returning = vi.fn().mockResolvedValue([{ id: 'meeting' }]);
  const set = vi.fn(() => ({ where: () => ({ returning }) }));
  const db = { update: () => ({ set }) } as unknown as Database;
  const locator = {
    first: () => locator,
    filter: () => locator,
    isVisible: () => Promise.resolve(false),
  };
  const insertText = vi.fn();
  const page = {
    once: vi.fn(),
    isClosed: () => false,
    locator: () => locator,
    getByText: () => locator,
    screenshot: () => Promise.resolve(Buffer.from('image')),
    mouse: { move: vi.fn(), down: vi.fn(), up: vi.fn(), wheel: vi.fn() },
    keyboard: { insertText, press: vi.fn() },
  } as unknown as Page;
  const session = new MeetAssistance(page, db, 'meeting', new Date(), 60_000);
  return { page, session, set, returning, insertText };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('Meet join assistance', () => {
  it('waits for the automatic operation before allowing manual control, then resumes at the selected stage', async () => {
    vi.useFakeTimers();
    const { session, insertText } = setup();
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const automatic = session.run(() => pending);
    const automaticResult = automatic.then(
      () => {
        throw new Error('Expected automatic operation to pause');
      },
      (error: unknown) => {
        expect(error).toMatchObject({ stage: 'lobby' });
      },
    );
    const pause = session.pause();
    await expect(session.input({ type: 'text', text: 'not yet' })).rejects.toThrow();
    finish();
    await pause;
    expect((await session.snapshot()).mode).toBe('manual');
    await session.input({ type: 'text', text: 'hello' });
    expect(insertText).toHaveBeenCalledWith('hello');
    const next = vi.fn(() => Promise.resolve());
    const blocked = session.run(next);
    const blockedResult = blocked.then(
      () => {
        throw new Error('Expected operation to be interrupted');
      },
      (error: unknown) => {
        expect(error).toBeInstanceOf(MeetJoinResumed);
      },
    );
    await session.resume('lobby');
    await Promise.all([automaticResult, blockedResult]);
    expect(next).not.toHaveBeenCalled();
    session.close();
  });

  it('gives each pause five minutes and refuses a late resume', async () => {
    vi.useFakeTimers();
    const { session } = setup();
    await session.pause();
    const first = await session.snapshot();
    expect(Date.parse(first.expiresAt ?? '') - Date.now()).toBe(300_000);
    await vi.advanceTimersByTimeAsync(200_000);
    const waiting = session.run(() => Promise.resolve());
    const resumed = waiting.then(
      () => {
        throw new Error('Expected operation to resume');
      },
      (error: unknown) => {
        expect(error).toMatchObject({ stage: 'prejoin' });
      },
    );
    await session.resume('prejoin');
    await resumed;
    await session.pause();
    const second = await session.snapshot();
    expect(Date.parse(second.expiresAt ?? '') - Date.now()).toBe(300_000);
    const waitingAgain = session.run(() => Promise.resolve());
    const expired = waitingAgain.then(
      () => {
        throw new Error('Expected session to time out');
      },
      (error: unknown) => {
        expect(error).toBeInstanceOf(Error);
        if (!(error instanceof Error)) throw error;
        expect(error.message).toContain('timed out');
      },
    );
    await vi.advanceTimersByTimeAsync(300_000);
    await expired;
    await expect(session.resume('lobby')).rejects.toThrow('timed out');
    await expect(session.input({ type: 'key', key: 'Enter' })).rejects.toThrow('timed out');
    session.close();
  });

  it('keeps an automatic error available for help, then fails on expiry', async () => {
    vi.useFakeTimers();
    const { session } = setup();
    const waiting = session.waitForHelp(new Error('Prejoin did not load'));
    const expired = waiting.then(
      () => {
        throw new Error('Expected session to time out');
      },
      (error: unknown) => {
        expect(error).toBeInstanceOf(Error);
        if (!(error instanceof Error)) throw error;
        expect(error.message).toContain('timed out');
      },
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(await session.snapshot()).toMatchObject({
      mode: 'manual',
      message: 'Prejoin did not load',
    });
    await vi.advanceTimersByTimeAsync(300_000);
    await expired;
    await expect(session.waitForHelp(new Error('again'))).rejects.toThrow('timed out');
    session.close();
  });

  it('rejects a pause when the meeting claim is no longer active', async () => {
    const { session, returning } = setup();
    returning.mockResolvedValue([]);
    await expect(session.pause()).rejects.toThrow('no longer joining');
    await expect(session.run(() => Promise.resolve())).rejects.toThrow('closed');
  });

  it('isolates and closes replaced meeting sessions', () => {
    const registry = new MeetAssistanceRegistry();
    const first = setup().session;
    const second = setup().session;
    const other = setup().session;
    registry.set('a', first);
    registry.set('b', other);
    registry.set('a', second);
    expect(first.complete()).toBe(false);
    registry.remove('a', first);
    expect(registry.get('a')).toBe(second);
    expect(registry.get('b')).toBe(other);
    registry.remove('a', second);
    registry.remove('b', other);
  });

  it('authenticates browser requests and rejects stale session commands', async () => {
    const secret = 'a-long-enough-test-secret';
    const registry = new MeetAssistanceRegistry();
    const meetingId = '00000000-0000-4000-8000-000000000001';
    const otherId = '00000000-0000-4000-8000-000000000002';
    const first = setup().session;
    const other = setup().session;
    registry.set(meetingId, first);
    registry.set(otherId, other);
    const server = googleBrowserServer({} as GoogleBrowserLogin, secret, registry);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    try {
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('No server port');
      const url = `http://127.0.0.1:${address.port}/meet-browser/${meetingId}`;
      const headers = {
        authorization: `Bearer ${googleBrowserToken(secret)}`,
        'content-type': 'application/json',
      };
      expect((await fetch(url)).status).toBe(401);
      const response = await fetch(url, { headers });
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(await response.json()).toMatchObject({ id: first.id });
      const send = (body: unknown) =>
        fetch(url, { method: 'POST', headers, body: JSON.stringify(body) });
      expect((await send({ id: other.id, action: 'pause' })).status).toBe(409);
      expect(
        (await send({ id: first.id, action: 'input', input: { type: 'key', key: 'Enter' } }))
          .status,
      ).toBe(409);
      expect((await send({ id: first.id, action: 'pause' })).status).toBe(200);
      expect(
        (await send({ id: first.id, action: 'input', input: { type: 'key', key: 'F12' } })).status,
      ).toBe(400);
      expect(
        (await send({ id: first.id, action: 'input', input: { type: 'key', key: 'Enter' } }))
          .status,
      ).toBe(200);
      registry.set(meetingId, setup().session);
      expect((await send({ id: first.id, action: 'resume', stage: 'lobby' })).status).toBe(409);
      expect(
        (await fetch(`http://127.0.0.1:${address.port}/meet-browser/${otherId}`, { headers }))
          .status,
      ).toBe(200);
    } finally {
      registry.get(meetingId)?.close();
      other.close();
      await new Promise<void>((resolve, reject) =>
        server.close((error) => {
          if (error) reject(error);
          else resolve();
        }),
      );
    }
  });
});
