// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const fake = vi.hoisted(() => ({
  start: vi.fn(),
  unavailable: undefined as string | undefined,
}));

vi.mock('../recorder/hooks.js', () => ({
  useFinishRedirect: () => undefined,
  useOnline: () => true,
  usePhoneConfig: () => ({ enabled: true, consentText: 'Ask for consent.' }),
  useRecorderSession: () => ({
    phase: 'idle',
    source: 'microphone',
    unfinished: [],
    wakeLock: 'idle',
  }),
  useTicker: () => 0,
}));
vi.mock('../recorder/session.js', () => ({
  recorderSession: { elapsed: () => 0, hasGap: () => false, start: fake.start },
}));
vi.mock('../recorder/tab.js', () => ({ tabCaptureUnavailableReason: () => fake.unavailable }));
vi.mock('../EventPicker.js', () => ({
  EventPicker: () => null,
  useLinkableEvents: () => [],
  windowAround: () => ({ from: new Date(), to: new Date() }),
}));
vi.mock('../Confirm.js', () => ({ useConfirm: () => vi.fn() }));
vi.mock('../recorder/UnfinishedBanner.js', () => ({ UnfinishedBanner: () => null }));
vi.mock('../recorder/speakerPreference.js', () => ({
  loadSpeakerPreference: () => undefined,
  saveSpeakerPreference: vi.fn(),
}));

import { Record } from './Record.js';

let container: HTMLDivElement;
let root: Root;

const button = (label: string): HTMLButtonElement => {
  const found = [...container.querySelectorAll('button')].find(
    (element) =>
      element.textContent.trim() === label || element.getAttribute('aria-label') === label,
  );
  if (!found) throw new Error(`Missing button: ${label}`);
  return found;
};

beforeEach(() => {
  fake.start.mockReset();
  fake.unavailable = undefined;
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  HTMLDialogElement.prototype.showModal = vi.fn();
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() => {
    root.render(<Record />);
  });
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('recording source selection', () => {
  it('only starts tab capture after the red button and consent', () => {
    act(() => {
      button('Browser tab').click();
    });
    expect(container.querySelector('dialog')).toBeNull();
    expect(fake.start).not.toHaveBeenCalled();
    expect(button('Browser tab').getAttribute('aria-pressed')).toBe('true');

    act(() => {
      button('Start recording').click();
    });
    expect(container.querySelector('dialog')).not.toBeNull();
    expect(fake.start).not.toHaveBeenCalled();
    act(() => {
      button('I understand, start recording').click();
    });
    expect(fake.start).toHaveBeenCalledWith(undefined, undefined, 'tab', false);
  });

  it('disables tab selection when unsupported, while allowing microphone recording', () => {
    fake.unavailable = 'Tab recording requires HTTPS.';
    act(() => {
      root.render(<Record />);
    });
    expect(button('Browser tab').disabled).toBe(true);
    expect(container.textContent).toContain('Tab recording requires HTTPS.');
    act(() => {
      button('Start recording').click();
    });
    act(() => {
      button('I understand, start recording').click();
    });
    expect(fake.start).toHaveBeenCalledWith(undefined, undefined, 'microphone', false);
  });
});
