import type { Platform } from '@openminutes/platforms';
import type { Page } from 'playwright-core';
import type { RoomRecord } from './room-store.js';
import { RoomTracker, SAMPLE_INTERVAL_MS } from './room-tracker.js';

export interface RoomScraper {
  readonly tracker: RoomTracker;
  readonly startedAt: Date;
  stop(): Promise<RoomRecord>;
}

/** Takes the page itself, or a getter when the bot may rejoin on a new page during the meeting. */
export function startRoomScraper(
  platform: Platform,
  page: Page | (() => Page),
  selfName: string,
): RoomScraper {
  const currentPage = typeof page === 'function' ? page : () => page;
  const tracker = new RoomTracker();
  const startedAt = new Date();
  const elapsed = () => Date.now() - startedAt.getTime();
  const state = { running: true };

  const loop = (async () => {
    while (state.running) {
      const began = Date.now();
      try {
        tracker.observe(await platform.scrapeRoom(currentPage(), selfName), elapsed());
      } catch {
        // The page may be navigating or closing, the next sample or the watch loop will tell.
      }
      const wait = SAMPLE_INTERVAL_MS - (Date.now() - began);
      if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    }
  })();

  return {
    tracker,
    startedAt,
    async stop() {
      state.running = false;
      await loop;
      return tracker.finish(elapsed());
    },
  };
}
