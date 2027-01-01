import { once } from 'node:events';
import type { Server } from 'node:http';
import {
  googleBrowserToken,
  loadGoogleSession,
  SettingsStore,
  type GoogleBrowserState,
  type GoogleStorageState,
} from '@openminutes/core';
import { settings as settingsTable } from '@openminutes/db';
import { createTestDatabase } from '@openminutes/db/testing';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { GoogleBrowserLogin } from './google-browser-login.js';
import { googleBrowserServer } from './google-browser-server.js';

const secret = 'a-long-enough-test-secret';
const cookie = {
  name: 'SID',
  value: 'private-google-cookie',
  domain: '.google.com',
  path: '/',
  expires: Date.now() / 1000 + 86_400,
  httpOnly: true,
  secure: true,
  sameSite: 'None',
} as const;

function fakeBrowser() {
  let cookies: (typeof cookie)[] = [];
  let url = 'https://accounts.google.com/';
  let accountVisible = false;
  const page = {
    goto: vi.fn((target: string) => {
      url = target;
      return Promise.resolve();
    }),
    url: () => url,
    locator: () => ({ first: () => ({ isVisible: () => Promise.resolve(accountVisible) }) }),
    screenshot: vi.fn().mockResolvedValue(Buffer.from('jpeg')),
    isClosed: () => false,
    keyboard: {
      insertText: vi.fn().mockResolvedValue(undefined),
      press: vi.fn().mockResolvedValue(undefined),
    },
    mouse: {
      move: vi.fn().mockResolvedValue(undefined),
      down: vi.fn().mockResolvedValue(undefined),
      up: vi.fn().mockResolvedValue(undefined),
      wheel: vi.fn().mockResolvedValue(undefined),
    },
  };
  const context = {
    newPage: () => Promise.resolve(page),
    setDefaultTimeout: vi.fn(),
    cookies: () => Promise.resolve(cookies),
    storageState: (): Promise<GoogleStorageState> => Promise.resolve({ cookies, origins: [] }),
  };
  const browser = {
    newContext: () => Promise.resolve(context),
    close: vi.fn().mockResolvedValue(undefined),
  };
  return {
    page,
    browser,
    signIn: () => {
      cookies = [cookie];
      url = 'https://myaccount.google.com/';
      accountVisible = true;
    },
    challenge: () => {
      cookies = [cookie];
      url = 'https://accounts.google.com/v3/signin/challenge/ipp';
      accountVisible = false;
    },
  };
}

describe('server Google browser sign-in', () => {
  let test: Awaited<ReturnType<typeof createTestDatabase>>;
  let settings: SettingsStore;
  let login: GoogleBrowserLogin | undefined;
  let server: Server | undefined;

  beforeAll(async () => {
    test = await createTestDatabase();
    settings = new SettingsStore(test.db, secret);
  });
  afterEach(async () => {
    vi.useRealTimers();
    if (server) {
      const current = server;
      await new Promise<void>((resolve, reject) => {
        current.close((error) => {
          if (error) reject(error);
          else resolve();
        });
      });
      server = undefined;
    }
    const currentLogin = login;
    if (currentLogin) await currentLogin.run(() => currentLogin.finish());
    vi.restoreAllMocks();
  });
  afterAll(() => test.close());

  function setup() {
    const fake = fakeBrowser();
    const launch = vi.fn(() => Promise.resolve(fake.browser));
    const instance = new GoogleBrowserLogin(settings, launch);
    login = instance;
    return { ...fake, launch, login: instance };
  }

  it('streams screenshots and forwards input without returning session cookies', async () => {
    const { page, launch, login } = setup();
    const state = await login.run(() => login.start());
    expect(state).toMatchObject({
      status: 'active',
      image: Buffer.from('jpeg').toString('base64'),
    });
    expect(JSON.stringify(state)).not.toContain(cookie.value);
    expect(await login.run(() => login.start())).toMatchObject({ id: state.id });
    expect(launch).toHaveBeenCalledTimes(1);
    await login.run(() => login.input({ type: 'pointer', action: 'down', x: 100, y: 200 }));
    await login.run(() => login.input({ type: 'pointer', action: 'move', x: 120, y: 220 }));
    await login.run(() => login.input({ type: 'pointer', action: 'up', x: 120, y: 220 }));
    await login.run(() => login.input({ type: 'text', text: 'bot@example.com' }));
    await login.run(() => login.input({ type: 'key', key: 'Enter' }));
    await login.run(() => login.input({ type: 'scroll', deltaY: 500 }));
    expect(page.mouse.move).toHaveBeenCalledWith(100, 200);
    expect(page.mouse.move).toHaveBeenCalledWith(120, 220);
    expect(page.mouse.down).toHaveBeenCalledOnce();
    expect(page.mouse.up).toHaveBeenCalledOnce();
    expect(page.keyboard.insertText).toHaveBeenCalledWith('bot@example.com');
    expect(page.keyboard.press).toHaveBeenCalledWith('Enter');
    expect(page.mouse.wheel).toHaveBeenCalledWith(0, 500);
  });

  it('saves the signed-in session encrypted and closes Chromium automatically', async () => {
    const { signIn, browser, page, login } = setup();
    await login.run(() => login.start());
    signIn();
    const now = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(now);
    expect((await login.run(() => login.snapshot())).status).toBe('active');
    vi.mocked(Date.now).mockReturnValue(now + 2000);
    const state = await login.run(() => login.snapshot());
    expect(state.status).toBe('completed');
    expect(state.image).toBeUndefined();
    expect(browser.close).toHaveBeenCalledTimes(1);
    expect(page.goto).toHaveBeenCalledTimes(1);
    expect((await loadGoogleSession(settings))?.cookies[0]?.value).toBe(cookie.value);
    expect(JSON.stringify(await test.db.select().from(settingsTable))).not.toContain(cookie.value);
  });

  it('saves even if the web page stops polling', async () => {
    const { signIn, browser, login } = setup();
    await login.run(() => login.start());
    signIn();
    await vi.waitFor(
      () => {
        // The monitor, not snapshot(), performs the save.
        expect(browser.close).toHaveBeenCalledTimes(1);
      },
      { timeout: 5000 },
    );
    expect((await login.run(() => login.snapshot())).status).toBe('completed');
  });

  it('closes on cancellation or timeout without overwriting an existing session', async () => {
    const previous = await loadGoogleSession(settings);
    const { browser, login } = setup();
    await login.run(() => login.start());
    await login.run(() => login.finish());
    expect(browser.close).toHaveBeenCalledTimes(1);
    expect(await loadGoogleSession(settings)).toEqual(previous);
    vi.useFakeTimers();
    await login.run(() => login.start());
    await vi.advanceTimersByTimeAsync(10 * 60_000 + 1);
    expect(await login.run(() => login.snapshot())).toMatchObject({
      status: 'failed',
      expiresAt: null,
    });
    expect(browser.close).toHaveBeenCalledTimes(2);
  });

  it('reports launch and save errors instead of claiming success', async () => {
    const { signIn, browser, login: instance } = setup();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await instance.run(() => instance.start());
    signIn();
    const now = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(now);
    await instance.run(() => instance.snapshot());
    vi.mocked(Date.now).mockReturnValue(now + 2000);
    vi.spyOn(settings, 'set').mockRejectedValueOnce(new Error('database unavailable'));
    expect((await instance.run(() => instance.snapshot())).status).toBe('failed');
    expect(browser.close).toHaveBeenCalledTimes(1);
    const unavailable = new GoogleBrowserLogin(settings, () =>
      Promise.reject(new Error('no display')),
    );
    login = unavailable;
    expect((await unavailable.run(() => unavailable.start())).status).toBe('failed');
  });

  it('does not navigate away or save while Google is still challenging the user', async () => {
    const previous = await loadGoogleSession(settings);
    const { challenge, signIn, page, browser, login } = setup();
    const now = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(now);
    await login.run(() => login.start());
    challenge();
    vi.mocked(Date.now).mockReturnValue(now + 10_000);
    expect((await login.run(() => login.snapshot())).status).toBe('active');
    expect(page.goto).toHaveBeenCalledTimes(1);
    expect(browser.close).not.toHaveBeenCalled();
    expect(await loadGoogleSession(settings)).toEqual(previous);
    signIn();
    expect((await login.run(() => login.snapshot())).status).toBe('active');
    challenge();
    vi.mocked(Date.now).mockReturnValue(now + 12_000);
    expect((await login.run(() => login.snapshot())).status).toBe('active');
    signIn();
    expect((await login.run(() => login.snapshot())).status).toBe('active');
    vi.mocked(Date.now).mockReturnValue(now + 14_000);
    expect((await login.run(() => login.snapshot())).status).toBe('completed');
  });

  it('authenticates internal requests and rejects stale or invalid input', async () => {
    const { page, login } = setup();
    server = googleBrowserServer(login, secret);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('No server port');
    const url = `http://127.0.0.1:${address.port}/google-browser`;
    const headers = {
      authorization: `Bearer ${googleBrowserToken(secret)}`,
      'content-type': 'application/json',
    };
    expect((await fetch(url)).status).toBe(401);
    const state = (await (
      await fetch(url, { method: 'POST', headers })
    ).json()) as GoogleBrowserState;
    if (!state.id) throw new Error('No browser id');
    const input = (id: string, value: unknown) =>
      fetch(url, {
        method: 'PUT',
        headers,
        body: JSON.stringify({ id, input: value }),
      });
    expect(
      (await input(state.id, { type: 'pointer', action: 'down', x: 1280, y: 10 })).status,
    ).toBe(400);
    expect(
      (await input('00000000-0000-4000-8000-000000000000', { type: 'key', key: 'Enter' })).status,
    ).toBe(409);
    expect((await input(state.id, { type: 'key', key: 'F12' })).status).toBe(400);
    expect((await input(state.id, { type: 'text', text: 'test' })).status).toBe(200);
    expect(page.keyboard.insertText).toHaveBeenCalledWith('test');
    expect(
      (await fetch(url, { method: 'DELETE', headers, body: JSON.stringify({ id: state.id }) }))
        .status,
    ).toBe(200);
    expect((await input(state.id, { type: 'text', text: 'stale' })).status).toBe(409);
  });
});
