import { openMicrophone } from './microphone.js';

export function tabCaptureUnavailableReason(): string | undefined {
  if (!window.isSecureContext) return 'Tab recording requires HTTPS or localhost.';
  if (
    !('mediaDevices' in navigator) ||
    typeof navigator.mediaDevices.getDisplayMedia !== 'function' ||
    typeof MediaRecorder === 'undefined' ||
    typeof AudioContext === 'undefined'
  ) {
    return 'This browser does not support tab audio recording. Use Chrome or Edge on a desktop.';
  }
  const { userAgent, maxTouchPoints } = navigator;
  if (
    !/(?:Chrome|Chromium|Edg)\//.test(userAgent) ||
    /Android|iPhone|iPad|iPod/.test(userAgent) ||
    (/Macintosh/.test(userAgent) && maxTouchPoints > 1)
  ) {
    return 'Tab audio recording requires a desktop Chromium browser, such as Chrome or Edge.';
  }
  return undefined;
}

export interface TabCapture {
  stream: MediaStream;
  tabAnalyser: AnalyserNode;
  microphoneAnalyser: AnalyserNode | undefined;
  onEnded: (callback: () => void) => void;
  close: () => void;
}

export async function openTab(includeMicrophone: boolean): Promise<TabCapture> {
  if (!window.isSecureContext) {
    throw new Error('Recording needs a secure connection. Open OpenMinutes over HTTPS.');
  }
  if (
    !('mediaDevices' in navigator) ||
    typeof navigator.mediaDevices.getDisplayMedia === 'undefined' ||
    typeof MediaRecorder === 'undefined' ||
    typeof AudioContext === 'undefined'
  ) {
    throw new Error(
      'Tab audio recording is not supported in this browser. Use Chrome or Edge on a desktop.',
    );
  }

  let display: MediaStream | undefined;
  let microphone: MediaStream | undefined;
  let audio: AudioContext | undefined;
  let output: MediaStream | undefined;
  let ended = false;
  const hasEnded = () => ended;
  let onEnded: (() => void) | undefined;
  try {
    display = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
    const video = display.getVideoTracks()[0];
    const tabAudio = display.getAudioTracks()[0];
    if (!video || !tabAudio) {
      throw new Error('No tab audio was shared. Select a browser tab and enable audio sharing.');
    }
    const surface = video.getSettings().displaySurface;
    if (surface && surface !== 'browser') {
      throw new Error('Select a browser tab and enable audio sharing.');
    }
    const sharingEnded = () => {
      if (ended) return;
      ended = true;
      onEnded?.();
    };
    video.addEventListener('ended', sharingEnded);
    tabAudio.addEventListener('ended', sharingEnded);
    if (video.readyState !== 'live' || tabAudio.readyState !== 'live') sharingEnded();
    if (includeMicrophone) microphone = await openMicrophone();
    if (hasEnded())
      throw new Error('Tab sharing stopped before recording started. Please try again.');

    audio = new AudioContext();
    const destination = audio.createMediaStreamDestination();
    output = destination.stream;
    const tabSource = audio.createMediaStreamSource(new MediaStream([tabAudio]));
    const tabAnalyser = audio.createAnalyser();
    tabAnalyser.fftSize = 512;
    tabSource.connect(destination);
    tabSource.connect(tabAnalyser);
    let microphoneAnalyser: AnalyserNode | undefined;
    if (microphone) {
      const microphoneSource = audio.createMediaStreamSource(microphone);
      microphoneAnalyser = audio.createAnalyser();
      microphoneAnalyser.fftSize = 512;
      microphoneSource.connect(destination);
      microphoneSource.connect(microphoneAnalyser);
    }
    await audio.resume();
    if (hasEnded())
      throw new Error('Tab sharing stopped before recording started. Please try again.');

    const context = audio;
    const shared = display;
    const mic = microphone;
    let closed = false;
    return {
      stream: destination.stream,
      tabAnalyser,
      microphoneAnalyser,
      onEnded: (callback) => {
        onEnded = callback;
        if (ended) callback();
      },
      close: () => {
        if (closed) return;
        closed = true;
        onEnded = undefined;
        for (const track of [
          ...shared.getTracks(),
          ...(mic?.getTracks() ?? []),
          ...destination.stream.getTracks(),
        ]) {
          track.stop();
        }
        void context.close().catch((error: unknown) => {
          console.error('Could not close tab audio', error);
        });
      },
    };
  } catch (error) {
    for (const track of [
      ...(display?.getTracks() ?? []),
      ...(microphone?.getTracks() ?? []),
      ...(output?.getTracks() ?? []),
    ]) {
      track.stop();
    }
    if (audio) {
      await audio.close().catch((closeError: unknown) => {
        console.error('Could not close tab audio', closeError);
      });
    }
    if (error instanceof DOMException && error.name === 'NotAllowedError') {
      throw new Error('Tab sharing was cancelled or blocked. Allow sharing and try again.');
    }
    throw error;
  }
}
