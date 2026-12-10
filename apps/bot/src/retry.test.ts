import { describe, expect, it, vi } from 'vitest';
import { retrying } from './retry.js';

describe('retrying', () => {
  const sleep = () => Promise.resolve();

  it('returns the result after a transient failure', async () => {
    const work = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new Error('Connection terminated'))
      .mockResolvedValue('ok');
    const onRetry = vi.fn();
    expect(await retrying(work, { sleep, onRetry })).toBe('ok');
    expect(work).toHaveBeenCalledTimes(2);
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('throws the last error once every attempt failed', async () => {
    const work = vi.fn(() => Promise.reject(new Error('down')));
    await expect(retrying(work, { attempts: 3, sleep })).rejects.toThrow('down');
    expect(work).toHaveBeenCalledTimes(3);
  });
});
