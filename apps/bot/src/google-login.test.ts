import { describe, expect, it } from 'vitest';
import type { GoogleContext, GooglePage } from './google-browser.js';
import { signInToGoogle } from './google-login.js';

// Mirrors the real sign-in page seen on 2026-10-22: the email field is a text input named
// identifier, and the password step has the path /v3/signin/challenge/pwd before its field renders.
function fakeSignIn() {
  const fills: string[] = [];
  let url = 'about:blank';
  let step: 'email' | 'pending' | 'password' | 'done' = 'email';
  let polls = 0;
  const visible = (selector: string) =>
    (selector === 'input[name="identifier"]' && step === 'email') ||
    (selector === 'input[name="Passwd"]' && step === 'password');
  const page: GooglePage = {
    goto: () => {
      url = 'https://accounts.google.com/v3/signin/identifier';
      return Promise.resolve();
    },
    url: () => url,
    locator: (selector) => ({
      isVisible: () => Promise.resolve(visible(selector)),
      count: () => Promise.resolve(visible(selector) ? 1 : 0),
      fill: (value) => {
        fills.push(`${selector}=${value}`);
        return Promise.resolve();
      },
      click: () => {
        if (selector === '#identifierNext') {
          step = 'pending';
          url = 'https://accounts.google.com/v3/signin/challenge/pwd';
        }
        if (selector === '#passwordNext') step = 'done';
        return Promise.resolve();
      },
    }),
    innerText: () => Promise.resolve(''),
    waitForTimeout: () => {
      if (step === 'pending' && ++polls >= 2) step = 'password';
      return Promise.resolve();
    },
  };
  const context: GoogleContext = {
    newPage: () => Promise.resolve(page),
    storageState: () => Promise.resolve({ cookies: [], origins: [] }),
    cookies: () => Promise.resolve(step === 'done' ? [{ name: 'SID' }] : []),
  };
  return { page, context, fills };
}

describe('signInToGoogle', () => {
  it('types into the real email field and waits for the password step', async () => {
    const { page, context, fills } = fakeSignIn();
    const outcome = await signInToGoogle(context, page, {
      email: 'bot@example.com',
      password: 'pw',
    });
    expect(outcome).toEqual({ ok: true });
    expect(fills).toEqual(['input[name="identifier"]=bot@example.com', 'input[name="Passwd"]=pw']);
  });

  it('names the stage and page path when the sign-in times out', async () => {
    const { page, context } = fakeSignIn();
    const real = Date.now;
    let calls = 0;
    Date.now = () => real() + (calls++ > 3 ? 100_000 : 0);
    try {
      const outcome = await signInToGoogle(
        context,
        { ...page, waitForTimeout: () => Promise.resolve() },
        {
          email: 'bot@example.com',
          password: 'pw',
        },
      );
      expect(outcome).toEqual({
        ok: false,
        reason:
          'The Google sign-in did not finish in time (before the password step, stuck on /v3/signin/challenge/pwd, code field not in the page)',
      });
    } finally {
      Date.now = real;
    }
  });

  it('fills the authenticator code when the field is in the page but not reported visible', async () => {
    const fills: string[] = [];
    let signedIn = false;
    const page: GooglePage = {
      goto: () => Promise.resolve(),
      url: () => 'https://accounts.google.com/v3/signin/challenge/totp',
      locator: (selector) => ({
        isVisible: () => Promise.resolve(false),
        count: () => Promise.resolve(selector === 'input[name="totpPin"]' ? 1 : 0),
        fill: (value, options) => {
          fills.push(`${selector}=${value}:${options?.force === true}`);
          return Promise.resolve();
        },
        click: () => {
          if (selector === '#totpNext') signedIn = true;
          return Promise.resolve();
        },
      }),
      innerText: () => Promise.resolve(''),
      waitForTimeout: () => Promise.resolve(),
    };
    const context: GoogleContext = {
      newPage: () => Promise.resolve(page),
      storageState: () => Promise.resolve({ cookies: [], origins: [] }),
      cookies: () => Promise.resolve(signedIn ? [{ name: 'SID' }] : []),
    };
    const outcome = await signInToGoogle(
      context,
      page,
      { email: 'bot@example.com', password: 'pw', totpSecret: 'JBSWY3DPEHPK3PXP' },
      () => new Date(0),
    );
    expect(outcome).toEqual({ ok: true });
    expect(fills.at(-1)).toMatch(/^input\[name="totpPin"\]=\d{6}:true$/);
  });
});
