import type { Platform } from '@openminutes/platforms';
import type { Page } from 'playwright-core';
import { describe, expect, it, vi } from 'vitest';
import { stayInMeeting, watchMeeting, type WatchReason } from './watch.js';

type Step = 'active' | 'ended' | Error;

function scripted(states: Step[], counts: number[], closed = false) {
  let poll = 0;
  const at = <T>(list: T[]): T => list[Math.min(poll, list.length - 1)] as T;
  const platform = {
    state: () => {
      const step = at(states);
      return step instanceof Error ? Promise.reject(step) : Promise.resolve(step);
    },
  } as unknown as Platform;

  let clock = 0;
  const limits = {
    maxDurationMs: 60_000,
    aloneTimeoutMs: 10_000,
    pollIntervalMs: 1_000,
    participantCount: () => at(counts),
    now: () => clock,
    sleep: (ms: number) => {
      clock += ms;
      poll += 1;
      return Promise.resolve();
    },
  };
  return { platform, limits, page: { isClosed: () => closed } as unknown as Page };
}

describe('watchMeeting', () => {
  it('stops once the meeting has ended for two polls in a row', async () => {
    const { platform, limits, page } = scripted(
      ['active', 'ended', 'active', 'ended', 'ended'],
      [3],
    );
    expect(await watchMeeting(platform, page, limits)).toBe('ended');
    expect(limits.now()).toBe(4_000);
  });

  it('leaves after being alone for the timeout', async () => {
    const { platform, limits, page } = scripted(['active'], [3, 3, 1]);
    expect(await watchMeeting(platform, page, limits)).toBe('alone');
    expect(limits.now()).toBe(12_000);
  });

  it('leaves a meeting the bot was admitted to when nobody else is in it', async () => {
    const { platform, limits, page } = scripted(['active'], [1]);
    expect(await watchMeeting(platform, page, limits)).toBe('alone');
    expect(limits.now()).toBe(10_000);
  });

  it('resets the alone timer when someone returns', async () => {
    const counts = [1, 1, 1, 1, 1, 2, 1];
    const { platform, limits, page } = scripted(['active'], counts);
    await watchMeeting(platform, page, limits);
    expect(limits.now()).toBeGreaterThanOrEqual(5_000 + 10_000);
  });

  it('stops at the maximum duration', async () => {
    const { platform, limits, page } = scripted(['active'], [5]);
    expect(await watchMeeting(platform, page, limits)).toBe('max_duration');
    expect(limits.now()).toBe(60_000);
  });

  it('reports the page as lost when it crashed instead of ending the meeting', async () => {
    const { platform, limits, page } = scripted(
      ['active', new Error('locator.isVisible: Target crashed')],
      [3],
    );
    expect(await watchMeeting(platform, page, limits)).toBe('lost');
    expect(limits.now()).toBe(1_000);
  });

  it('reports the page as lost once it is closed', async () => {
    const { platform, limits, page } = scripted([new Error('anything')], [3], true);
    expect(await watchMeeting(platform, page, limits)).toBe('lost');
  });

  it('rides out a few transient errors and keeps watching', async () => {
    const flaky = new Error('Timeout 30000ms exceeded');
    const { platform, limits, page } = scripted(
      ['active', flaky, flaky, flaky, 'active', 'ended', 'ended'],
      [3],
    );
    expect(await watchMeeting(platform, page, limits)).toBe('ended');
    expect(limits.now()).toBe(6_000);
  });

  it('gives up on a page that keeps failing', async () => {
    const { platform, limits, page } = scripted(['active', new Error('Timeout')], [3]);
    expect(await watchMeeting(platform, page, limits)).toBe('lost');
    expect(limits.now()).toBe(5_000);
  });

  it('counts the maximum duration from the original start after a rejoin', async () => {
    const { platform, limits, page } = scripted(['active'], [5]);
    expect(await watchMeeting(platform, page, { ...limits, startedAt: -50_000 })).toBe(
      'max_duration',
    );
    expect(limits.now()).toBe(10_000);
  });

  it('keeps going when the poll hook throws', async () => {
    const { platform, limits, page } = scripted(['active', 'ended', 'ended'], [3]);
    const onPoll = () => Promise.reject(new Error('mic check failed'));
    expect(await watchMeeting(platform, page, { ...limits, onPoll })).toBe('ended');
  });
});

describe('stayInMeeting', () => {
  const sleep = () => Promise.resolve();
  const watching = (...reasons: WatchReason[]) => {
    const watch = vi.fn<() => Promise<WatchReason>>();
    for (const reason of reasons) watch.mockResolvedValueOnce(reason);
    return watch;
  };

  it('rejoins after a crash and keeps watching until the meeting ends', async () => {
    const watch = watching('lost', 'ended');
    const rejoin = vi.fn(() => Promise.resolve());
    const reason = await stayInMeeting({
      watch,
      rejoin,
      isFinal: () => false,
      stopped: () => false,
      sleep,
    });
    expect(reason).toBe('ended');
    expect(rejoin).toHaveBeenCalledTimes(1);
    expect(watch).toHaveBeenCalledTimes(2);
  });

  it('retries a failing rejoin with growing pauses', async () => {
    const rejoin = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(new Error('launch failed'))
      .mockRejectedValueOnce(new Error('navigation timeout'))
      .mockResolvedValue(undefined);
    const pauses: number[] = [];
    const reason = await stayInMeeting({
      watch: watching('lost', 'alone'),
      rejoin,
      isFinal: () => false,
      stopped: () => false,
      sleep: (ms) => {
        pauses.push(ms);
        return Promise.resolve();
      },
    });
    expect(reason).toBe('alone');
    expect(pauses).toEqual([5_000, 10_000, 20_000]);
  });

  it('gives up after the last attempt', async () => {
    const rejoin = vi.fn(() => Promise.reject(new Error('still down')));
    const reason = await stayInMeeting({
      watch: watching('lost'),
      rejoin,
      isFinal: () => false,
      stopped: () => false,
      attempts: 4,
      sleep,
    });
    expect(reason).toBe('lost');
    expect(rejoin).toHaveBeenCalledTimes(4);
  });

  it('stops at a join error that will not change, such as the meeting having ended', async () => {
    const rejoin = vi.fn(() => Promise.reject(new Error('meeting ended')));
    const reason = await stayInMeeting({
      watch: watching('lost'),
      rejoin,
      isFinal: () => true,
      stopped: () => false,
      sleep,
    });
    expect(reason).toBe('lost');
    expect(rejoin).toHaveBeenCalledTimes(1);
  });

  it('does not rejoin a meeting the worker closed', async () => {
    const rejoin = vi.fn(() => Promise.resolve());
    const reason = await stayInMeeting({
      watch: watching('lost'),
      rejoin,
      isFinal: () => false,
      stopped: () => true,
      sleep,
    });
    expect(reason).toBe('lost');
    expect(rejoin).not.toHaveBeenCalled();
  });

  it('stops rejoining once the maximum duration is reached', async () => {
    const rejoin = vi.fn(() => Promise.reject(new Error('still down')));
    let clock = 0;
    const reason = await stayInMeeting({
      watch: watching('lost'),
      rejoin,
      isFinal: () => false,
      stopped: () => false,
      deadline: 20_000,
      now: () => clock,
      sleep: (ms) => {
        clock += ms;
        return Promise.resolve();
      },
    });
    expect(reason).toBe('max_duration');
    expect(rejoin).toHaveBeenCalledTimes(2);
  });

  it('survives several crashes in one meeting', async () => {
    const rejoin = vi.fn(() => Promise.resolve());
    const reason = await stayInMeeting({
      watch: watching('lost', 'lost', 'lost', 'max_duration'),
      rejoin,
      isFinal: () => false,
      stopped: () => false,
      sleep,
    });
    expect(reason).toBe('max_duration');
    expect(rejoin).toHaveBeenCalledTimes(3);
  });
});
