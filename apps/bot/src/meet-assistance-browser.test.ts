import { existsSync } from 'node:fs';
import type { Database } from '@openminutes/db';
import { fixturePage, meet } from '@openminutes/platforms';
import { chromium } from 'playwright-core';
import { describe, expect, it, vi } from 'vitest';
import { MeetAssistance } from './meet-assistance.js';

const fixture = fixturePage(new URL('https://meet.google.com/abc-defg-hij'));
if (!fixture) throw new Error('Missing Meet fixture');

describe.skipIf(!existsSync(chromium.executablePath()))('Meet assistance with Chromium', () => {
  it('pauses at prejoin, accepts input, and resumes safely from the signed-in lobby', async () => {
    const browser = await chromium.launch({ args: ['--no-sandbox'] });
    try {
      const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
      await context.addCookies([
        { name: 'SID', value: 'fixture-session', domain: '.google.com', path: '/', expires: -1 },
      ]);
      await context.route('https://meet.google.com/**', (route) =>
        route.fulfill({ contentType: 'text/html', body: fixture }),
      );
      const page = await context.newPage();
      const db = {
        update: () => ({
          set: () => ({ where: () => ({ returning: () => Promise.resolve([{ id: 'm' }]) }) }),
        }),
      } as unknown as Database;
      const assistance = new MeetAssistance(page, db, 'm', new Date(), 10_000);
      const onLobby = vi.fn();
      const joining = meet.join(
        page,
        'https://meet.google.com/abc-defg-hij?lobby=3000&dialogAfter=0',
        {
          displayName: 'Bot',
          cameraOn: false,
          lobbyTimeoutMs: 10_000,
          signedIn: true,
          onLobby,
          meetAssistance: assistance,
        },
      );
      void joining.catch(() => undefined);
      await assistance.pause();
      expect((await assistance.snapshot()).suggestion).toBe('prejoin');
      const mic = await page.locator('#mic').boundingBox();
      if (!mic) throw new Error('No microphone control');
      const point = { x: Math.floor(mic.x + mic.width / 2), y: Math.floor(mic.y + mic.height / 2) };
      await assistance.input({ type: 'pointer', action: 'down', ...point });
      await assistance.input({ type: 'pointer', action: 'up', ...point });
      expect(await page.locator('body').getAttribute('data-mic')).toBe('off');
      await assistance.resume('prejoin');
      await expect.poll(() => onLobby.mock.calls.length).toBe(1);
      await assistance.pause();
      expect(await page.locator('button[aria-label="Leave call"]').isVisible()).toBe(true);
      expect((await assistance.snapshot()).suggestion).toBe('lobby');
      await expect(assistance.resume('connected')).rejects.toThrow('not yet');
      await expect
        .poll(async () => (await assistance.snapshot()).suggestion, { timeout: 6000 })
        .toBe('connected');
      await assistance.resume('connected');
      await joining;
      expect(await page.locator('[data-disable-scrim-click-to-close]').count()).toBe(0);
      expect(await page.locator('[data-participant-id]').count()).toBeGreaterThan(0);
    } finally {
      await browser.close();
    }
  }, 20_000);
});
