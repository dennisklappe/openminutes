import type { Locator, Page } from 'playwright-core';
import { parseMeetingLink } from './meeting-link.js';
import { muteMicrophone, type MicControl, type MicState } from './mic.js';
import { scrapeTeamsChat } from './teams-chat.js';
import { parseTeamsRoom } from './teams-dom.js';
import { teamsLocators, teamsRoomSelectors } from './teams-selectors.js';
import {
  JoinError,
  type JoinOptions,
  type MeetingState,
  type Platform,
  type RoomSnapshot,
} from './types.js';

const PAGE_LOAD_TIMEOUT_MS = 30_000;
const POLL_INTERVAL_MS = 500;

// The Teams pre-join screen validates the display name: it only accepts
// letters, numbers, spaces and - ' . _ @. Any other character keeps the
// Join now button disabled with "Your name can only include letters,
// numbers, spaces, and these symbols: - ' . _ @".
// Combining marks (\p{M}) are kept so scripts NFC does not fully compose
// (Devanagari and friends) survive, and typographic apostrophes map to '.
const DISALLOWED_NAME_CHARACTERS = /[^\p{L}\p{N}\p{M} '._@-]/gu;

export const allowedDisplayName = (name: string): string => {
  const sanitized = name
    .normalize('NFC')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(DISALLOWED_NAME_CHARACTERS, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return sanitized || 'Notetaker';
};
async function switchOff(toggle: Locator): Promise<void> {
  if (await toggle.isChecked()) await toggle.uncheck({ force: true });
}

async function readMic(toggle: Locator): Promise<MicState> {
  if ((await toggle.count()) === 0) return 'unknown';
  if ((await toggle.getAttribute('type')) === 'checkbox') {
    return (await toggle.isChecked()) ? 'on' : 'off';
  }
  const label = (await toggle.getAttribute('aria-label')) ?? (await toggle.getAttribute('title'));
  if (/^unmute/i.test(label ?? '')) return 'off';
  return /^mute/i.test(label ?? '') ? 'on' : 'unknown';
}

const teamsMic = (page: Page): MicControl => {
  const toggle = teamsLocators(page).micToggle.first();
  return {
    state: () => readMic(toggle),
    toggle: () => toggle.click({ force: true }),
    wait: (ms) => page.waitForTimeout(ms),
  };
};

async function failure(page: Page): Promise<JoinError | undefined> {
  const s = teamsLocators(page);
  if (await s.anonymousBlockedNotice.first().isVisible()) {
    return new JoinError('anonymous_blocked', 'This tenant blocks anonymous guests');
  }
  if (await s.deniedNotice.first().isVisible()) {
    return new JoinError('denied', 'The organizer denied the request to join');
  }
  if (await s.endedNotice.first().isVisible()) {
    return new JoinError('meeting_ended', 'The meeting has already ended');
  }
  return undefined;
}

const SIGN_IN_HOSTS = new Set(['login.microsoftonline.com', 'login.live.com']);

const isSignInPage = (page: Page) => SIGN_IN_HOSTS.has(new URL(page.url()).hostname);

const sessionExpired = () =>
  new JoinError(
    'session_expired',
    'The Microsoft session of the bot expired, import a new session file under Settings, Microsoft Teams sign-in',
  );

/**
 * Signed in, Teams shows no name field on the pre-join screen: the account name is used. A
 * redirect to the Microsoft sign-in page, or a name field after all, means the session is gone.
 */
async function signedInPrejoin(page: Page): Promise<void> {
  const s = teamsLocators(page);
  const prejoin = s.joinButton.or(s.nameInput).or(s.anonymousBlockedNotice).first();
  const deadline = Date.now() + PAGE_LOAD_TIMEOUT_MS;
  while (!(await prejoin.isVisible())) {
    if (isSignInPage(page)) throw sessionExpired();
    if (await s.launcherJoin.isVisible()) await s.launcherJoin.click().catch(() => undefined);
    if (Date.now() > deadline) throw new Error('The Teams join page did not load');
    await page.waitForTimeout(POLL_INTERVAL_MS / 2);
  }
  if (await s.nameInput.isVisible()) throw sessionExpired();
  const blocked = await failure(page);
  if (blocked) throw blocked;
}

async function waitForAdmission(page: Page, options: JoinOptions): Promise<void> {
  const s = teamsLocators(page);
  const deadline = Date.now() + options.lobbyTimeoutMs;
  let announcedLobby = false;
  while (!(await s.hangupButton.isVisible())) {
    if (options.signedIn && isSignInPage(page)) throw sessionExpired();
    const error = await failure(page);
    if (error) throw error;
    if (!announcedLobby && (await s.lobbyNotice.first().isVisible())) {
      announcedLobby = true;
      await options.onLobby();
    }
    if (Date.now() > deadline) {
      throw new JoinError('lobby_timeout', 'Nobody admitted the bot before the lobby timeout');
    }
    await page.waitForTimeout(POLL_INTERVAL_MS);
  }
}

export const teams: Platform = {
  id: 'teams',
  label: 'Microsoft Teams',

  detect: (url) => parseMeetingLink(url)?.platform === 'teams',

  async join(page: Page, url: string, options: JoinOptions): Promise<void> {
    const s = teamsLocators(page);
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: PAGE_LOAD_TIMEOUT_MS });
    if (options.signedIn) {
      await signedInPrejoin(page);
      await muteMicrophone(teamsMic(page));
      if (!options.cameraOn) await switchOff(s.cameraToggle);
      await s.joinButton.click();
      await waitForAdmission(page, options);
      return;
    }
    await s.launcherJoin.or(s.nameInput).first().waitFor({ timeout: PAGE_LOAD_TIMEOUT_MS });
    if (await s.launcherJoin.isVisible()) await s.launcherJoin.click();

    await s.nameInput
      .or(s.anonymousBlockedNotice.first())
      .first()
      .waitFor({ timeout: PAGE_LOAD_TIMEOUT_MS });
    const blocked = await failure(page);
    if (blocked && !(await s.nameInput.isVisible())) throw blocked;

    await s.nameInput.fill(allowedDisplayName(options.displayName));
    await muteMicrophone(teamsMic(page));
    if (!options.cameraOn) await switchOff(s.cameraToggle);
    await s.joinButton.click();

    await waitForAdmission(page, options);
  },

  async sendChatMessage(page: Page, text: string): Promise<void> {
    const s = teamsLocators(page);
    if (!(await s.chatInput.isVisible())) await s.chatButton.click();
    await s.chatInput.fill(text);
    await s.chatSend.click();
  },

  muteMicrophone: (page) => muteMicrophone(teamsMic(page)),

  async leave(page: Page): Promise<void> {
    const { hangupButton } = teamsLocators(page);
    if (await hangupButton.isVisible()) await hangupButton.click();
  },

  async state(page: Page): Promise<MeetingState> {
    return (await teamsLocators(page).hangupButton.isVisible()) ? 'active' : 'ended';
  },

  async scrapeRoom(page: Page, selfName: string): Promise<RoomSnapshot> {
    const room = await page.evaluate<RoomSnapshot>(
      `(${parseTeamsRoom.toString()})(document, ${JSON.stringify(teamsRoomSelectors)})`,
    );
    if (room.participants.length > 0) return room;
    const alone = await teamsLocators(page).aloneNotice.first().isVisible();
    if (alone) return { participants: [selfName], speaking: [] };
    // No tiles and no People count: either the bot is alone (Teams hides the
    // count for a single participant) or the count is momentarily unreadable.
    // Reporting headcount 1 starts the alone timer (by default 60 seconds,
    // bot.alone_timeout_seconds), which only fires after it holds for the
    // full timeout, so a transient render cannot end a meeting.
    return { participants: [], speaking: [], headcount: room.headcount ?? 1 };
  },

  scrapeChat: scrapeTeamsChat,
};
