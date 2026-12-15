import type { Locator, Page } from 'playwright-core';
import { scrapeMeetChat } from './meet-chat.js';
import { meetSelectors as domSelectors, parseMeetRoom } from './meet-dom.js';
import { MEET_DIALOG_DISMISS, meetLocators } from './meet-selectors.js';
import { parseMeetingLink } from './meeting-link.js';
import { muteMicrophone, type MicControl } from './mic.js';
import {
  JoinError,
  type JoinOptions,
  type MeetingState,
  type Platform,
  type RoomSnapshot,
} from './types.js';

const PAGE_LOAD_TIMEOUT_MS = 30_000;
const POLL_INTERVAL_MS = 500;
const DIALOG_CLICK_TIMEOUT_MS = 2_000;
const DIALOG_ATTEMPTS = 3;
const LEAVE_CLICK_TIMEOUT_MS = 5_000;
const LEFT_TIMEOUT_MS = 2_000;

async function muteIfOn(button: Locator): Promise<void> {
  if (await button.first().isVisible()) await button.first().click();
}

const meetMic = (page: Page): MicControl => {
  const s = meetLocators(page);
  return {
    state: async () => {
      if (await s.micOff.first().isVisible()) return 'off';
      return (await s.micOn.first().isVisible()) ? 'on' : 'unknown';
    },
    toggle: () => s.micOn.first().click(),
    wait: (ms) => page.waitForTimeout(ms),
  };
};

/**
 * Closes modal dialogs that cover the call, such as the notice that the meeting is recorded or that
 * Gemini takes notes, with a button that keeps the bot in the call. Escape when none matches.
 * True when a dialog was there and is gone now.
 */
async function dismissDialogs(page: Page): Promise<boolean> {
  const { blockingDialog } = meetLocators(page);
  let found = false;
  for (let attempt = 0; attempt < DIALOG_ATTEMPTS; attempt++) {
    if ((await blockingDialog.count()) === 0) break;
    found = true;
    const button = blockingDialog
      .getByRole('button', { name: MEET_DIALOG_DISMISS })
      .filter({ visible: true })
      .first();
    if (await button.isVisible()) {
      await button.click({ timeout: DIALOG_CLICK_TIMEOUT_MS }).catch(() => undefined);
    } else {
      await page.keyboard.press('Escape');
    }
    await page.waitForTimeout(POLL_INTERVAL_MS / 2);
  }
  return found && (await blockingDialog.count()) === 0;
}

const isSignInPage = (page: Page) => new URL(page.url()).hostname === 'accounts.google.com';

const signedOut = async (page: Page, nameInput: Locator) =>
  isSignInPage(page) || (await nameInput.isVisible());

async function waitForPrejoin(page: Page, signedIn: boolean): Promise<void> {
  const s = meetLocators(page);
  const prejoin = s.nameInput.or(s.joinButton).or(s.blockedNotice).first();
  const deadline = Date.now() + PAGE_LOAD_TIMEOUT_MS;
  while (!(await prejoin.isVisible())) {
    if (signedIn && isSignInPage(page)) throw sessionExpired();
    if (Date.now() > deadline) throw new Error('The Meet join page did not load');
    await page.waitForTimeout(POLL_INTERVAL_MS / 2);
  }
}

const sessionExpired = () =>
  new JoinError(
    'session_expired',
    'The Google session of the bot expired, sign in again under Settings, Google Meet sign-in',
  );

export const meet: Platform = {
  id: 'meet',
  label: 'Google Meet',

  detect: (url) => parseMeetingLink(url)?.platform === 'meet',

  async join(page: Page, url: string, options: JoinOptions): Promise<void> {
    const s = meetLocators(page);
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: PAGE_LOAD_TIMEOUT_MS });
    await waitForPrejoin(page, options.signedIn === true);
    if (options.signedIn && (await signedOut(page, s.nameInput))) throw sessionExpired();
    if (await s.blockedNotice.isVisible()) {
      throw new JoinError('blocked', 'Google Meet does not allow this guest to join');
    }

    if (!options.signedIn) await s.nameInput.fill(options.displayName);
    await muteMicrophone(meetMic(page));
    if (!options.cameraOn) await muteIfOn(s.cameraOn);
    await s.joinButton.first().click();

    const deadline = Date.now() + options.lobbyTimeoutMs;
    let announcedLobby = false;
    // A signed-in bot sees the Leave call button while it waits in the lobby, so the button alone
    // does not prove the host let it in.
    while (!(await s.leaveButton.isVisible()) || (await s.lobbyNotice.isVisible())) {
      if (options.signedIn && (await signedOut(page, s.nameInput))) throw sessionExpired();
      if (await s.deniedNotice.isVisible()) {
        throw new JoinError('denied', 'The host denied the request to join');
      }
      if (await s.blockedNotice.isVisible()) {
        throw new JoinError('blocked', 'Google Meet refused the request to join');
      }
      if (!announcedLobby && (await s.lobbyNotice.isVisible())) {
        announcedLobby = true;
        await options.onLobby();
      }
      if (Date.now() > deadline) {
        throw new JoinError('lobby_timeout', 'Nobody admitted the bot before the lobby timeout');
      }
      await page.waitForTimeout(POLL_INTERVAL_MS);
    }
    // Meet can hold an admitted bot behind a consent dialog (recording, Gemini notes) that shows
    // only the bot itself until Join now is pressed.
    await dismissDialogs(page);
  },

  async sendChatMessage(page: Page, text: string): Promise<void> {
    const s = meetLocators(page);
    await dismissDialogs(page);
    if (!(await s.chatInput.isVisible())) await s.chatButton.click();
    await s.chatInput.fill(text);
    await s.chatSend.click();
  },

  muteMicrophone: (page) => muteMicrophone(meetMic(page)),

  dismissDialogs,

  async leave(page: Page): Promise<void> {
    const leaveButton = meetLocators(page).leaveButton.first();
    if (!(await leaveButton.isVisible())) return;
    await dismissDialogs(page);
    // A dialog that cannot be closed takes pointer clicks, so fall back to a click event on the
    // button itself and then to the keyboard.
    const attempts = [
      () => leaveButton.click({ timeout: LEAVE_CLICK_TIMEOUT_MS }),
      () => leaveButton.dispatchEvent('click'),
      async () => {
        await leaveButton.focus();
        await page.keyboard.press('Enter');
      },
    ];
    let lastError: unknown;
    for (const attempt of attempts) {
      try {
        await attempt();
        await leaveButton.waitFor({ state: 'hidden', timeout: LEFT_TIMEOUT_MS });
        return;
      } catch (error) {
        lastError = error;
      }
    }
    throw new Error('Could not leave the Google Meet call', { cause: lastError });
  },

  async state(page: Page): Promise<MeetingState> {
    return (await meetLocators(page).leaveButton.isVisible()) ? 'active' : 'ended';
  },

  scrapeRoom(page: Page, selfName: string): Promise<RoomSnapshot> {
    return page.evaluate<RoomSnapshot>(
      `(${parseMeetRoom.toString()})(document, ${JSON.stringify(domSelectors)}, ${JSON.stringify(selfName)})`,
    );
  },

  scrapeChat: scrapeMeetChat,
};
