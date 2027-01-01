import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const fake = vi.hoisted(() => {
  const capture = {
    mimeType: 'audio/webm',
    begin: vi.fn(),
    pause: vi.fn(),
    resume: vi.fn(),
    elapsed: vi.fn(() => 10_000),
    stop: vi.fn(() => Promise.resolve(2)),
  };
  const state: { onEnded: (() => void) | undefined; ended: boolean } = {
    onEnded: undefined,
    ended: false,
  };
  const tab = {
    stream: { getTracks: () => [] },
    close: vi.fn(),
    onEnded: (callback: () => void) => {
      state.onEnded = callback;
      if (state.ended) callback();
    },
  };
  return {
    capture,
    state,
    tab,
    openTab: vi.fn(() => Promise.resolve(tab)),
    openMicrophone: vi.fn(() => Promise.resolve({ getTracks: () => [] })),
    kick: vi.fn(() => Promise.resolve({ kind: 'idle' as const })),
  };
});

vi.mock('./tab.js', () => ({ openTab: fake.openTab }));
vi.mock('./microphone.js', () => ({ openMicrophone: fake.openMicrophone }));
vi.mock('./capture.js', () => ({ prepareCapture: () => fake.capture }));
vi.mock('./runner.js', () => ({
  UploadRunner: class {
    kick = fake.kick;
  },
}));

import { recorderSession } from './session.js';

beforeEach(() => {
  vi.clearAllMocks();
  fake.state.onEnded = undefined;
  fake.state.ended = false;
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'visible' }));
  vi.stubGlobal('navigator', {});
  vi.stubGlobal(
    'AudioContext',
    class {
      resume() {
        return Promise.resolve();
      }
      close() {
        return Promise.resolve();
      }
      createAnalyser() {
        return { fftSize: 0 };
      }
      createMediaStreamSource() {
        return { connect: vi.fn() };
      }
    },
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('recording session with tab sharing', () => {
  it('stops and saves a paused recording when the shared tab ends', async () => {
    await recorderSession.start(2, 'event', 'tab', true);
    expect(fake.openTab).toHaveBeenCalledWith(true);
    expect(recorderSession.getSnapshot().phase).toBe('recording');
    recorderSession.pause();
    fake.state.onEnded?.();
    await vi.waitFor(() => {
      expect(recorderSession.getSnapshot().phase).toBe('uploading');
    });
    expect(fake.capture.stop).toHaveBeenCalledOnce();
    expect(fake.tab.close).toHaveBeenCalledOnce();
    expect(fake.kick).toHaveBeenCalledOnce();
  });
});
