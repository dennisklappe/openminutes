import {
  botAccountName,
  joinJobExpirySeconds,
  lobbyTimeoutMessage,
  loadBotProfile,
  type JoinJobPayload,
  type JobSender,
  type LocalStorage,
  type SettingsStore,
} from '@openminutes/core';
import { audioFiles, eq, meetings, type Database, type MeetingStatus } from '@openminutes/db';
import {
  JoinError,
  MeetJoinResumed,
  parseMeetingLink,
  platformById,
  type JoinFailureReason,
  type Platform,
} from '@openminutes/platforms';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright-core';
import { createAudioSink, type AudioSink } from './audio-sink.js';
import { prepareBotSession, type BotSession } from './bot-session.js';
import type { BotEnv } from './env.js';
import { accountFor, type BotAccount } from './bot-accounts.js';
import { contextOptions, launchHeadless, type LaunchGoogleBrowser } from './google-browser.js';
import { loudMicSamples, installMicGuard } from './mic-guard.js';
import { startHeartbeat } from './heartbeat.js';
import { startRecording, type Recording } from './recorder.js';
import { startChatScraper, type ChatScraper } from './chat-scraper.js';
import { saveChat } from './chat-store.js';
import { saveRoom } from './room-store.js';
import { startRoomScraper, type RoomScraper } from './scraper.js';
import { claimSlot } from './slots.js';
import { retrying } from './retry.js';
import { stayInMeeting, watchMeeting } from './watch.js';
import { MeetAssistance, type MeetAssistanceRegistry } from './meet-assistance.js';

interface BotDeps {
  db: Database;
  queue: JobSender;
  settings: SettingsStore;
  storage: LocalStorage;
  env: BotEnv;
  launchGoogleBrowser?: LaunchGoogleBrowser;
  meetAssistance?: MeetAssistanceRegistry;
}

class RetryAfterSignIn extends Error {}

const POLL_INTERVAL_MS = 2_000;
const SLOT_RETRY_MS = 30_000;
const JOIN_DEADLINE_GRACE_MS = 60_000;

function failureMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function withDeadline<T>(work: Promise<T>, ms: number, error: () => Error): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const expired = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(error());
    }, ms);
  });
  return Promise.race([work, expired]).finally(() => {
    clearTimeout(timer);
  });
}

const isSessionExpired = (error: unknown) =>
  error instanceof JoinError && error.reason === 'session_expired';

const FINAL_JOIN_REASONS: readonly JoinFailureReason[] = [
  'meeting_ended',
  'denied',
  'blocked',
  'anonymous_blocked',
  'session_expired',
];

/** A rejoin that failed like this will not work on the next attempt either. */
const isFinalJoinError = (error: unknown) =>
  error instanceof JoinError && FINAL_JOIN_REASONS.includes(error.reason);

/**
 * Signs in again with saved credentials after a join found the session expired. Throws the
 * join error, with the sign-in failure added, when that is not possible.
 */
async function signBackIn(
  deps: BotDeps,
  account: BotAccount | undefined,
  error: unknown,
): Promise<void> {
  if (!account || !isSessionExpired(error)) throw error;
  const outcome = await account.signIn({
    settings: deps.settings,
    launch: deps.launchGoogleBrowser ?? launchHeadless(deps.env),
  });
  if (outcome.ok) return;
  if (!outcome.reason) throw error;
  throw new JoinError(
    'session_expired',
    `${failureMessage(error)}. Signing in again failed: ${outcome.reason}`,
  );
}

async function keepMicMuted(platform: Platform, page: Page, meetingId: string): Promise<void> {
  const muted = await platform.muteMicrophone(page).catch(() => false);
  if (!muted) console.error(`meeting ${meetingId}: the microphone could not be confirmed muted`);
}

function guardMic(platform: Platform, page: Page, meetingId: string): () => Promise<void> {
  let seen = 0;
  return async () => {
    const loud = await loudMicSamples(page).catch(() => seen);
    if (loud <= seen) return;
    seen = loud;
    console.error(`meeting ${meetingId}: the outgoing microphone was not silent, muting again`);
    await keepMicMuted(platform, page, meetingId);
  };
}

/** Runs on every watch poll: closes dialogs that cover the call and keeps the microphone muted. */
function inCall(platform: Platform, page: Page, meetingId: string): () => Promise<void> {
  const mic = guardMic(platform, page, meetingId);
  return async () => {
    const dismissed = await platform.dismissDialogs?.(page).catch(() => false);
    if (dismissed) console.log(`meeting ${meetingId}: closed a dialog that covered the call`);
    await mic();
  };
}

export async function runMeeting(
  deps: BotDeps,
  { meetingId, scheduledStart }: JoinJobPayload,
): Promise<void> {
  const { db } = deps;
  const [meeting] = await db.select().from(meetings).where(eq(meetings.id, meetingId));
  const platform = meeting && platformById(meeting.platform);
  if (meeting?.status !== 'scheduled' || !platform) return;
  if ((meeting.scheduledStart?.toISOString() ?? null) !== scheduledStart) return;
  const account = accountFor(platform.id);

  const setStatus = (status: MeetingStatus, extra: Partial<typeof meetings.$inferInsert> = {}) =>
    db
      .update(meetings)
      .set({ status, ...extra })
      .where(eq(meetings.id, meetingId));

  const [lobbySeconds, maxMinutes, aloneSeconds, maxConcurrent] = await Promise.all([
    deps.settings.getNumber('bot.lobby_timeout_seconds'),
    deps.settings.getNumber('bot.max_duration_minutes'),
    deps.settings.getNumber('bot.alone_timeout_seconds'),
    deps.settings.getNumber('bot.max_concurrent'),
  ]);

  const claimedAt = new Date();
  const requeued: string[] = [];
  const claim = await claimSlot(db, meetingId, maxConcurrent, claimedAt, requeued);
  for (const id of requeued) await deps.queue.send('meeting.schedule', { meetingId: id });
  if (claim === 'gone' || claim === 'duplicate') return;
  if (claim === 'full') {
    await db
      .update(meetings)
      .set({ error: 'Waiting for a free slot, the concurrent meeting limit is reached' })
      .where(eq(meetings.id, meetingId));
    await deps.queue.send(
      'meeting.join',
      { meetingId, scheduledStart },
      {
        startAfter: new Date(Date.now() + SLOT_RETRY_MS),
        expireInSeconds: joinJobExpirySeconds(lobbySeconds, maxMinutes, platform.id === 'meet'),
        retryLimit: 0,
      },
    );
    return;
  }

  let scraper: RoomScraper | undefined;
  // Signed in, Teams shows the bot under its account name, not the configured bot name.
  let accountName: string | undefined;
  const persistRoom = async () => {
    const finished = scraper;
    scraper = undefined;
    if (!finished) return;
    const room = await finished.stop();
    await saveRoom(db, meetingId, finished.startedAt, room, [
      await deps.settings.get('bot.name'),
      accountName,
    ]);
  };

  let chatScraper: ChatScraper | undefined;
  const persistChat = async () => {
    const finished = chatScraper;
    chatScraper = undefined;
    await finished?.stop();
  };

  let browser: Browser | undefined;
  const watchdog = { closed: false };
  const stopHeartbeat = startHeartbeat(db, meetingId, claimedAt, () => {
    watchdog.closed = true;
    void browser?.close().catch(() => undefined);
  });
  let session: BotSession | undefined;
  let recording: Recording | undefined;
  let sink: AudioSink | undefined;
  try {
    const profile = await loadBotProfile(deps.settings, deps.storage);
    session = await prepareBotSession(profile, deps.env, {
      onCameraError: (error) => {
        console.error('camera image could not be prepared, joining with the camera off', error);
      },
    });
    sink = await createAudioSink(meetingId);
    const { chromiumArgs } = session;
    const audioEnv = sink.env;
    const launchBrowser = async (): Promise<Browser> => {
      const launched = await chromium.launch({
        headless: false,
        args: chromiumArgs,
        env: { ...process.env, ...audioEnv },
      });
      browser = launched;
      return launched;
    };
    const { displayName, cameraOn } = session;
    const openSession = async (
      launched: Browser,
      onLobby: () => Promise<void>,
      assisted: boolean,
    ): Promise<{
      context: BrowserContext;
      page: Page;
      signedIn: boolean;
    }> => {
      const accountSession = await account?.load(deps.settings);
      const context = await launched.newContext(contextOptions(accountSession));
      await installMicGuard(context);
      const page = await context.newPage();
      const assistance =
        assisted && platform.id === 'meet' && deps.meetAssistance
          ? new MeetAssistance(page, db, meetingId, claimedAt, lobbySeconds * 1000)
          : undefined;
      if (assistance) deps.meetAssistance?.set(meetingId, assistance);
      let attemptedSignIn = false;
      try {
        await platform.join(
          page,
          parseMeetingLink(meeting.joinUrl)?.canonicalUrl ?? meeting.joinUrl,
          {
            displayName,
            cameraOn,
            lobbyTimeoutMs: lobbySeconds * 1000,
            signedIn: accountSession !== undefined,
            onLobby,
            ...(assistance && {
              meetAssistance: {
                run: <T>(fn: () => Promise<T>) => assistance.run(fn),
                complete: () => assistance.complete(),
                waitForHelp: async (failure: unknown): Promise<never> => {
                  if (!attemptedSignIn && isSessionExpired(failure)) {
                    attemptedSignIn = true;
                    let recovered = false;
                    try {
                      await assistance.run(() => signBackIn(deps, account, failure));
                      recovered = true;
                    } catch (error) {
                      if (error instanceof MeetJoinResumed) throw error;
                      failure = error;
                    }
                    if (recovered) throw new RetryAfterSignIn();
                  }
                  return assistance.waitForHelp(failure);
                },
              },
            }),
          },
        );
      } catch (error) {
        await context.close();
        throw error;
      } finally {
        if (assistance) deps.meetAssistance?.remove(meetingId, assistance);
      }
      accountName = botAccountName(accountSession);
      return { context, page, signedIn: accountSession !== undefined };
    };
    const lobbyTimeout = () => new JoinError('lobby_timeout', lobbyTimeoutMessage(lobbySeconds));
    const joinWith = async (launched: Browser, onLobby: () => Promise<void>, assisted = false) => {
      const openWithinDeadline = () =>
        assisted && platform.id === 'meet' && deps.meetAssistance
          ? openSession(launched, onLobby, true)
          : withDeadline(
              openSession(launched, onLobby, false),
              lobbySeconds * 1000 + JOIN_DEADLINE_GRACE_MS,
              lobbyTimeout,
            );
      try {
        return await openWithinDeadline();
      } catch (error) {
        if (!(error instanceof RetryAfterSignIn)) await signBackIn(deps, account, error);
        return await openWithinDeadline();
      }
    };
    const assistanceEnabled =
      platform.id === 'meet' && (await deps.settings.get('bot.google_join_assistance')) === 'true';
    const joined = await joinWith(
      await launchBrowser(),
      async () => {
        await setStatus('in_lobby');
      },
      assistanceEnabled,
    );
    const { context } = joined;
    let { page } = joined;

    if (joined.signedIn && account) {
      await account
        .refresh(deps.settings, await context.storageState({ indexedDB: account.indexedDB }))
        .catch((error: unknown) => {
          console.error(
            `meeting ${meetingId}: ${account.provider} session could not be refreshed`,
            error,
          );
        });
    }

    await keepMicMuted(platform, page, meetingId);

    if (session.joinMessage) {
      await platform.sendChatMessage(page, session.joinMessage).catch((error: unknown) => {
        console.error(`meeting ${meetingId}: join message could not be sent`, error);
      });
    }

    const directory = `meetings/${meetingId}`;
    const outputDir = await deps.storage.ensureDirectory(directory);
    recording = startRecording({
      inputArgs: ['-f', 'pulse', '-i', sink.source],
      outputDir,
      segmentSeconds: deps.env.OPENMINUTES_SEGMENT_SECONDS,
      onSegment: async ({ fileName, durationMs }) => {
        const path = `${directory}/${fileName}`;
        await db.insert(audioFiles).values({
          meetingId,
          path,
          durationMs,
          codec: 'opus',
          size: await deps.storage.size(path),
        });
      },
    });
    scraper = startRoomScraper(platform, () => page, displayName);
    chatScraper = startChatScraper({
      platform,
      page: () => page,
      selfName: displayName,
      startedAt: scraper.startedAt,
      save: (messages) => saveChat(db, meetingId, messages),
    });
    await setStatus('recording', { startedAt: scraper.startedAt });

    const recordingStartedAt = scraper.startedAt.getTime();
    // The recorder reads the audio sink, not the browser, so it keeps running while the bot
    // rejoins after a crash and the meeting stays one continuous recording.
    const reason = await stayInMeeting({
      watch: () =>
        watchMeeting(platform, page, {
          maxDurationMs: maxMinutes * 60_000,
          aloneTimeoutMs: aloneSeconds * 1000,
          pollIntervalMs: POLL_INTERVAL_MS,
          startedAt: recordingStartedAt,
          participantCount: () => scraper?.tracker.count ?? Number.POSITIVE_INFINITY,
          onPoll: inCall(platform, page, meetingId),
        }),
      rejoin: async () => {
        console.error(`meeting ${meetingId}: lost the meeting page, rejoining`);
        await browser?.close().catch(() => undefined);
        // Status stays recording: in the lobby again the worker would time the wait from the claim.
        const again = await joinWith(await launchBrowser(), () => Promise.resolve());
        page = again.page;
        await keepMicMuted(platform, page, meetingId);
        console.log(`meeting ${meetingId}: rejoined`);
      },
      isFinal: isFinalJoinError,
      stopped: () => watchdog.closed,
      deadline: recordingStartedAt + maxMinutes * 60_000,
    });
    if (watchdog.closed) throw new Error('closed by the worker watchdog');
    console.log(`meeting ${meetingId} finished: ${reason}`);
    await persistRoom();
    await persistChat();
    // The audio is already recorded: a failed leave only means the browser closes without it.
    await platform.leave(page).catch((error: unknown) => {
      console.error(`meeting ${meetingId}: leaving the call failed, closing the browser`, error);
    });
    await recording.stop();
    await retrying(() => setStatus('ended', { endedAt: new Date() }));
    await retrying(() => deps.queue.send('meeting.process', { meetingId }));
  } catch (error) {
    if (isSessionExpired(error) && account) {
      await account.markExpired(deps.settings).catch(() => undefined);
      await deps.queue
        .send('bot.session-alert', { reason: failureMessage(error), provider: account.provider })
        .catch(() => undefined);
    }
    await recording?.stop().catch(() => undefined);
    await persistRoom().catch(() => undefined);
    await persistChat().catch(() => undefined);
    if (watchdog.closed) {
      console.error(`meeting ${meetingId} was closed by the worker watchdog`);
    } else {
      const message =
        error instanceof JoinError && error.reason === 'lobby_timeout'
          ? lobbyTimeoutMessage(lobbySeconds)
          : failureMessage(error);
      await setStatus('failed', { endedAt: new Date(), error: message });
      console.error(`meeting ${meetingId} failed`, error);
    }
  } finally {
    stopHeartbeat();
    await browser?.close().catch(() => undefined);
    await sink?.dispose().catch(() => undefined);
    await session?.dispose();
  }
}
