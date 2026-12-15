import { randomUUID } from 'node:crypto';
import {
  parseGoogleSession,
  saveGoogleSession,
  type GoogleBrowserInput,
  type GoogleBrowserState,
  type SettingsStore,
} from '@openminutes/core';
import {
  chromium,
  type BrowserContext,
  type Keyboard,
  type Mouse,
  type Page,
} from 'playwright-core';
import { contextOptions, FINGERPRINT_ARGS } from './google-browser.js';

const LIFETIME_MS = 10 * 60_000;
const SETTLED_MS = 2_000;

interface LoginPage extends Pick<Page, 'screenshot' | 'isClosed' | 'url'> {
  goto(...args: Parameters<Page['goto']>): Promise<unknown>;
  locator(selector: string): { first(): { isVisible(): Promise<boolean> } };
  keyboard: Pick<Keyboard, 'insertText' | 'press'>;
  mouse: Pick<Mouse, 'move' | 'down' | 'up' | 'wheel'>;
}

interface LoginContext extends Pick<
  BrowserContext,
  'cookies' | 'storageState' | 'setDefaultTimeout'
> {
  newPage(): Promise<LoginPage>;
}

interface LoginBrowser {
  newContext(options: ReturnType<typeof contextOptions>): Promise<LoginContext>;
  close(): Promise<void>;
}

export class GoogleBrowserLogin {
  private browser: LoginBrowser | undefined;
  private context: LoginContext | undefined;
  private page: LoginPage | undefined;
  private timer?: ReturnType<typeof setTimeout>;
  private monitor?: ReturnType<typeof setTimeout>;
  private pending: Promise<unknown> = Promise.resolve();
  private signedInAt: number | undefined;
  private signedInUrl: string | undefined;
  private state: GoogleBrowserState = {
    id: null,
    status: 'idle',
    message: 'Start a browser to sign in.',
    expiresAt: null,
  };

  constructor(
    private readonly settings: SettingsStore,
    private readonly launch: () => Promise<LoginBrowser> = () =>
      chromium.launch({ headless: false, args: FINGERPRINT_ARGS }),
  ) {}

  // Screenshots, input, expiry and saving must not race with closing the browser.
  run<T>(action: () => Promise<T>): Promise<T> {
    const result = this.pending.then(action);
    this.pending = result.catch(() => undefined);
    return result;
  }

  async start(): Promise<GoogleBrowserState> {
    if (this.state.status === 'active') return this.snapshot();
    this.state = {
      id: randomUUID(),
      status: 'active',
      message: 'Sign in with the dedicated bot account. Complete any verification in this browser.',
      expiresAt: new Date(Date.now() + LIFETIME_MS).toISOString(),
    };
    try {
      this.browser = await this.launch();
      this.context = await this.browser.newContext(contextOptions());
      this.context.setDefaultTimeout(10_000);
      this.page = await this.context.newPage();
      const id = this.state.id;
      this.timer = setTimeout(() => {
        void this.run(async () => {
          if (id && this.matches(id))
            await this.finish('failed', 'Sign-in timed out. Start a new browser.');
        }).catch((error: unknown) => {
          console.error('Google sign-in cleanup failed', error);
        });
      }, LIFETIME_MS);
      this.timer.unref();
      await this.page.goto('https://accounts.google.com/', {
        waitUntil: 'domcontentloaded',
        timeout: 30_000,
      });
      this.scheduleCheck();
      return await this.snapshot();
    } catch (error) {
      console.error('Google browser sign-in could not start', error);
      return this.finish(
        'failed',
        'Could not open Google in Chromium. Check the bot display, network access and logs.',
      );
    }
  }

  async snapshot(): Promise<GoogleBrowserState> {
    if (this.state.status !== 'active') return { ...this.state };
    try {
      await this.checkSignIn();
      if (!this.page) return { ...this.state };
      const image = (
        await this.page.screenshot({ type: 'jpeg', quality: 65, timeout: 5000 })
      ).toString('base64');
      return { ...this.state, image };
    } catch (error) {
      console.error('Google browser sign-in failed', error);
      return this.finish('failed', 'The browser session failed. Check the bot logs and try again.');
    }
  }

  private scheduleCheck(): void {
    const id = this.state.id;
    this.monitor = setTimeout(() => {
      void this.run(async () => {
        if (!id || !this.matches(id)) return;
        await this.checkSignIn();
        if (this.state.status === 'active') this.scheduleCheck();
      }).catch((error: unknown) => {
        console.error('Google sign-in monitoring failed', error);
      });
    }, 1000);
    this.monitor.unref();
  }

  private async checkSignIn(): Promise<void> {
    if (this.state.status !== 'active') return;
    try {
      if (!this.page || this.page.isClosed() || !this.context) {
        await this.finish('failed', 'The browser was closed. Start a new browser.');
        return;
      }
      const url = this.page.url();
      const host = new URL(url).hostname;
      const accountVisible =
        (host === 'myaccount.google.com' || host === 'meet.google.com') &&
        (await this.page.locator('[aria-label^="Google Account:"]').first().isVisible());
      const hasCookie = (await this.context.cookies('https://accounts.google.com')).some(
        (c) => c.name === 'SID',
      );
      if (!accountVisible || !hasCookie || this.page.url() !== url) {
        this.signedInAt = undefined;
        this.signedInUrl = undefined;
        return;
      }
      if (this.signedInUrl !== url || this.signedInAt === undefined) {
        this.signedInUrl = url;
        this.signedInAt = Date.now();
        return;
      }
      if (Date.now() - this.signedInAt < SETTLED_MS) return;
      const session = parseGoogleSession(JSON.stringify(await this.context.storageState()));
      if (this.page.url() !== url) {
        this.signedInAt = undefined;
        this.signedInUrl = undefined;
        return;
      }
      await saveGoogleSession(this.settings, session);
      await this.finish('completed', 'Signed in. The session was saved encrypted on the server.');
    } catch (error) {
      console.error('Google browser sign-in failed', error);
      await this.finish('failed', 'The browser session failed. Check the bot logs and try again.');
    }
  }

  async input(input: GoogleBrowserInput): Promise<void> {
    if (!this.page || this.state.status !== 'active') throw new Error('No active browser');
    switch (input.type) {
      case 'pointer':
        await this.page.mouse.move(input.x, input.y);
        if (input.action === 'down') await this.page.mouse.down();
        if (input.action === 'up') await this.page.mouse.up();
        break;
      case 'text':
        await this.page.keyboard.insertText(input.text);
        break;
      case 'key':
        await this.page.keyboard.press(input.key);
        break;
      case 'scroll':
        await this.page.mouse.wheel(0, input.deltaY);
        break;
    }
  }

  matches(id: string): boolean {
    return this.state.status === 'active' && this.state.id === id;
  }

  async finish(
    status: GoogleBrowserState['status'] = 'idle',
    message = 'Browser closed. No session was saved.',
  ): Promise<GoogleBrowserState> {
    clearTimeout(this.timer);
    clearTimeout(this.monitor);
    this.state = { ...this.state, status, message, expiresAt: null };
    const browser = this.browser;
    this.browser = undefined;
    this.context = undefined;
    this.page = undefined;
    this.signedInAt = undefined;
    this.signedInUrl = undefined;
    await browser?.close();
    return { ...this.state };
  }
}
