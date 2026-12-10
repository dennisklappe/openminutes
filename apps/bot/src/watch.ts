import type { Page } from 'playwright-core';
import type { Platform } from '@openminutes/platforms';

type EndReason = 'ended' | 'alone' | 'max_duration';
/** The page or browser died, or kept failing, while the call itself may still be going. */
export type WatchReason = EndReason | 'lost';

interface WatchLimits {
  maxDurationMs: number;
  aloneTimeoutMs: number;
  pollIntervalMs: number;
  participantCount: () => number;
  onPoll?: () => Promise<void>;
  /** When the recording began, so the maximum duration counts across rejoins. */
  startedAt?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

const REQUIRED_ENDED_POLLS = 2;
/** Consecutive failed state reads, about 10 seconds, after which the page counts as lost. */
const MAX_FAILED_POLLS = 5;

const CRASH_PATTERN =
  /target crashed|page crashed|target page, context or browser has been closed|target closed|browser has been closed|browser has disconnected/i;

/** Whether an error from the page means the page or browser is gone and polling again is useless. */
export function isPageGone(error: unknown, page: Pick<Page, 'isClosed'>): boolean {
  if (page.isClosed()) return true;
  return error instanceof Error && CRASH_PATTERN.test(error.message);
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function watchMeeting(
  platform: Platform,
  page: Page,
  limits: WatchLimits,
): Promise<WatchReason> {
  const sleep = limits.sleep ?? defaultSleep;
  const now = limits.now ?? Date.now;
  const startedAt = limits.startedAt ?? now();
  let aloneSince: number | undefined;
  let endedPolls = 0;
  let failedPolls = 0;

  for (;;) {
    if (now() - startedAt >= limits.maxDurationMs) return 'max_duration';

    let state;
    try {
      state = await platform.state(page);
      failedPolls = 0;
    } catch (error) {
      failedPolls += 1;
      console.error(`reading the meeting state failed (${String(failedPolls)} in a row)`, error);
      if (isPageGone(error, page) || failedPolls >= MAX_FAILED_POLLS) return 'lost';
      await sleep(limits.pollIntervalMs);
      continue;
    }
    endedPolls = state === 'ended' ? endedPolls + 1 : 0;
    if (endedPolls >= REQUIRED_ENDED_POLLS) return 'ended';

    if (limits.participantCount() <= 1) {
      aloneSince ??= now();
      if (now() - aloneSince >= limits.aloneTimeoutMs) return 'alone';
    } else {
      aloneSince = undefined;
    }
    await limits.onPoll?.().catch((error: unknown) => {
      console.error('meeting poll hook failed', error);
    });
    await sleep(limits.pollIntervalMs);
  }
}

interface StayOptions {
  /** Watches the current page until the meeting ends or the page is lost. */
  watch: () => Promise<WatchReason>;
  /** Opens a fresh browser and joins the same meeting again; throws when that attempt failed. */
  rejoin: () => Promise<void>;
  /** A join error after which trying again is pointless, such as the meeting having ended. */
  isFinal: (error: unknown) => boolean;
  /** True once the meeting was closed from outside, which stops any further attempt. */
  stopped: () => boolean;
  /** When the maximum duration is reached, so rejoining does not run past it. */
  deadline?: number;
  attempts?: number;
  delayMs?: (attempt: number) => number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

export const REJOIN_ATTEMPTS = 10;
/** 5, 10, 20, 40 seconds, then a minute between attempts: about 7 minutes in total. */
export const rejoinDelayMs = (attempt: number) => Math.min(5_000 * 2 ** attempt, 60_000);

/**
 * Keeps the bot in the call: a crashed page or browser is not the end of the meeting, so the bot
 * rejoins with backoff and watches again. Gives up with 'lost' when every attempt failed.
 */
export async function stayInMeeting({
  watch,
  rejoin,
  isFinal,
  stopped,
  attempts = REJOIN_ATTEMPTS,
  delayMs = rejoinDelayMs,
  deadline = Number.POSITIVE_INFINITY,
  sleep = defaultSleep,
  now = Date.now,
}: StayOptions): Promise<WatchReason> {
  for (;;) {
    const reason = await watch();
    if (reason !== 'lost') return reason;
    let back = false;
    for (let attempt = 0; attempt < attempts && !back; attempt += 1) {
      await sleep(delayMs(attempt));
      if (stopped()) return 'lost';
      if (now() >= deadline) return 'max_duration';
      try {
        await rejoin();
        back = true;
      } catch (error) {
        console.error(`rejoin attempt ${String(attempt + 1)} of ${String(attempts)} failed`, error);
        if (isFinal(error)) return 'lost';
      }
    }
    if (!back) return 'lost';
  }
}
