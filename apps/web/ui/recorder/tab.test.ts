import { afterEach, describe, expect, it, vi } from 'vitest';
import { openTab, tabCaptureUnavailableReason } from './tab.js';

class Track extends EventTarget {
  readyState = 'live';
  stop = vi.fn(() => {
    this.readyState = 'ended';
  });

  constructor(
    readonly kind: 'audio' | 'video',
    readonly surface = 'browser',
  ) {
    super();
  }

  getSettings() {
    return { displaySurface: this.surface };
  }

  end() {
    this.readyState = 'ended';
    this.dispatchEvent(new Event('ended'));
  }
}

class Stream {
  constructor(private readonly tracks: Track[]) {}
  getTracks() {
    return this.tracks;
  }
  getAudioTracks() {
    return this.tracks.filter((track) => track.kind === 'audio');
  }
  getVideoTracks() {
    return this.tracks.filter((track) => track.kind === 'video');
  }
}

function setup() {
  const video = new Track('video');
  const tabAudio = new Track('audio');
  const micAudio = new Track('audio');
  const output = new Track('audio');
  const display = new Stream([video, tabAudio]);
  const microphone = new Stream([micAudio]);
  const getDisplayMedia = vi.fn(() => Promise.resolve(display));
  const getUserMedia = vi.fn(() => Promise.resolve(microphone));
  const connect = vi.fn();
  const createMediaStreamSource = vi.fn(() => ({ connect }));
  const resume = vi.fn(() => Promise.resolve());
  const close = vi.fn(() => Promise.resolve());
  vi.stubGlobal('window', { isSecureContext: true });
  vi.stubGlobal('navigator', { mediaDevices: { getDisplayMedia, getUserMedia } });
  vi.stubGlobal('MediaRecorder', function MediaRecorder() {});
  vi.stubGlobal('MediaStream', Stream);
  vi.stubGlobal(
    'AudioContext',
    class {
      createMediaStreamDestination() {
        return { stream: new Stream([output]) };
      }
      createAnalyser() {
        return { fftSize: 0 };
      }
      createMediaStreamSource = createMediaStreamSource;
      resume = resume;
      close = close;
    },
  );
  return {
    video,
    tabAudio,
    micAudio,
    output,
    getDisplayMedia,
    getUserMedia,
    createMediaStreamSource,
    resume,
    close,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('recording tab audio', () => {
  it('enables supported desktop Chromium and explains unsupported browsers and insecure origins', () => {
    setup();
    const mediaDevices = { getDisplayMedia: vi.fn() };
    vi.stubGlobal('navigator', {
      userAgent: 'Mozilla/5.0 Chrome/131.0.0.0 Safari/537.36',
      platform: 'Linux x86_64',
      maxTouchPoints: 0,
      mediaDevices,
    });
    expect(tabCaptureUnavailableReason()).toBeUndefined();
    vi.stubGlobal('navigator', {
      userAgent: 'Mozilla/5.0 Firefox/133.0',
      platform: 'Linux x86_64',
      maxTouchPoints: 0,
      mediaDevices,
    });
    expect(tabCaptureUnavailableReason()).toContain('desktop Chromium');
    vi.stubGlobal('navigator', {
      userAgent: 'Mozilla/5.0 Android Chrome/131.0.0.0',
      platform: 'Linux arm',
      maxTouchPoints: 5,
      mediaDevices,
    });
    expect(tabCaptureUnavailableReason()).toContain('desktop Chromium');
    vi.stubGlobal('navigator', {
      userAgent: 'Mozilla/5.0 Chrome/131.0.0.0',
      platform: 'Linux x86_64',
      maxTouchPoints: 0,
      mediaDevices: {},
    });
    expect(tabCaptureUnavailableReason()).toContain('does not support');
    vi.stubGlobal('window', { isSecureContext: false });
    expect(tabCaptureUnavailableReason()).toContain('HTTPS');
  });

  it('requests sharing immediately, mixes the optional microphone and releases every track', async () => {
    const fake = setup();
    const opening = openTab(true);
    expect(fake.getDisplayMedia).toHaveBeenCalledWith({ video: true, audio: true });
    const capture = await opening;
    expect(fake.getUserMedia).toHaveBeenCalledOnce();
    expect(fake.createMediaStreamSource).toHaveBeenCalledTimes(2);
    capture.close();
    capture.close();
    expect(fake.video.stop).toHaveBeenCalledOnce();
    expect(fake.tabAudio.stop).toHaveBeenCalledOnce();
    expect(fake.micAudio.stop).toHaveBeenCalledOnce();
    expect(fake.output.stop).toHaveBeenCalledOnce();
    expect(fake.close).toHaveBeenCalledOnce();
  });

  it('requires shared tab audio and releases a video-only share', async () => {
    const fake = setup();
    fake.getDisplayMedia.mockResolvedValue(new Stream([fake.video]));
    await expect(openTab(false)).rejects.toThrow('No tab audio was shared');
    expect(fake.video.stop).toHaveBeenCalledOnce();
    expect(fake.getUserMedia).not.toHaveBeenCalled();
  });

  it('explains a cancelled picker without requesting a microphone', async () => {
    const fake = setup();
    fake.getDisplayMedia.mockRejectedValue(new DOMException('Denied', 'NotAllowedError'));
    await expect(openTab(true)).rejects.toThrow('Tab sharing was cancelled or blocked');
    expect(fake.getUserMedia).not.toHaveBeenCalled();
  });

  it('rejects a shared window instead of a browser tab', async () => {
    const fake = setup();
    const windowTrack = new Track('video', 'window');
    fake.getDisplayMedia.mockResolvedValue(new Stream([windowTrack, fake.tabAudio]));
    await expect(openTab(false)).rejects.toThrow('Select a browser tab');
    expect(windowTrack.stop).toHaveBeenCalledOnce();
    expect(fake.tabAudio.stop).toHaveBeenCalledOnce();
  });

  it('notifies once when sharing ends, including before the callback is registered', async () => {
    const fake = setup();
    const capture = await openTab(false);
    fake.video.end();
    const onEnded = vi.fn();
    capture.onEnded(onEnded);
    fake.tabAudio.end();
    expect(onEnded).toHaveBeenCalledOnce();
    expect(fake.getUserMedia).not.toHaveBeenCalled();
    capture.close();
  });

  it('releases all streams if audio initialization fails', async () => {
    const fake = setup();
    fake.resume.mockRejectedValue(new Error('Audio initialization failed'));
    await expect(openTab(true)).rejects.toThrow('Audio initialization failed');
    expect(fake.video.stop).toHaveBeenCalledOnce();
    expect(fake.tabAudio.stop).toHaveBeenCalledOnce();
    expect(fake.micAudio.stop).toHaveBeenCalledOnce();
    expect(fake.output.stop).toHaveBeenCalledOnce();
    expect(fake.close).toHaveBeenCalledOnce();
  });

  it('cleans up when sharing ends while microphone permission is pending', async () => {
    const fake = setup();
    let allow!: (stream: Stream) => void;
    fake.getUserMedia.mockImplementation(
      () =>
        new Promise((resolve) => {
          allow = resolve;
        }),
    );
    const opening = openTab(true);
    await vi.waitFor(() => {
      expect(fake.getUserMedia).toHaveBeenCalledOnce();
    });
    fake.video.end();
    allow(new Stream([fake.micAudio]));
    await expect(opening).rejects.toThrow('Tab sharing stopped before recording started');
    expect(fake.video.stop).toHaveBeenCalledOnce();
    expect(fake.tabAudio.stop).toHaveBeenCalledOnce();
    expect(fake.micAudio.stop).toHaveBeenCalledOnce();
  });
});
