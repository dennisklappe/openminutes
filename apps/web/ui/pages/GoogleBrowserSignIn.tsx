import { useEffect, useRef, useState, type PointerEvent } from 'react';
import type { GoogleBrowserInput, GoogleBrowserState } from '@openminutes/core';
import type { GoogleSessionDto } from '../../src/dto.js';
import { api, errorMessage } from '../api.js';
import { Panel } from '../Panel.js';
import './google-browser.css';

const keys = [
  'Enter',
  'Tab',
  'Backspace',
  'Delete',
  'Escape',
  'ArrowLeft',
  'ArrowRight',
  'ArrowUp',
  'ArrowDown',
  'Home',
  'End',
] as const;
const isBrowserKey = (key: string): key is (typeof keys)[number] =>
  keys.some((allowed) => allowed === key);

export function GoogleBrowserSignIn({
  onChanged,
}: {
  onChanged: (next: GoogleSessionDto) => void;
}) {
  const [state, setState] = useState<GoogleBrowserState>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [text, setText] = useState('');
  const [refresh, setRefresh] = useState(0);
  const commands = useRef(Promise.resolve());
  const dragging = useRef(false);
  const lastMove = useRef(0);

  useEffect(() => {
    let disposed = false;
    const isDisposed = () => disposed;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const next = await api.googleBrowser();
        if (disposed) return;
        setState(next);
        if (next.status === 'completed') {
          const session = await api.googleSession();
          if (!isDisposed()) onChanged(session);
        } else if (next.status === 'active') timer = setTimeout(() => void poll(), 750);
      } catch (failure) {
        if (!disposed) setError(errorMessage(failure));
      }
    };
    void poll();
    return () => {
      disposed = true;
      clearTimeout(timer);
    };
  }, [refresh, onChanged]);

  const act = async (action: () => Promise<GoogleBrowserState>) => {
    setBusy(true);
    setError(undefined);
    try {
      setState(await action());
      setRefresh((value) => value + 1);
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  };

  const send = (input: GoogleBrowserInput) => {
    const id = state?.id;
    if (!id || state.status !== 'active') return;
    commands.current = commands.current
      .then(() => api.googleBrowserInput(id, input))
      .then(() => undefined)
      .catch((failure: unknown) => {
        setError(errorMessage(failure));
      });
  };
  const active = state?.status === 'active';
  const id = state?.id;
  const pointer = (event: PointerEvent<HTMLImageElement>, action: 'down' | 'up' | 'move') => {
    const rect = event.currentTarget.getBoundingClientRect();
    send({
      type: 'pointer',
      action,
      x: Math.min(1279, Math.max(0, Math.floor(((event.clientX - rect.left) * 1280) / rect.width))),
      y: Math.min(719, Math.max(0, Math.floor(((event.clientY - rect.top) * 720) / rect.height))),
    });
  };

  return (
    <Panel
      title="Sign in using the server browser"
      description="Chromium runs on the bot server. Use the dedicated bot account only. The session is saved encrypted automatically; no JSON file is needed."
      notice={error ? { ok: false, text: error } : undefined}
    >
      <p role="status">{state?.message}</p>
      <div className="actions">
        <button
          type="button"
          className="primary"
          disabled={busy || active}
          onClick={() => void act(api.startGoogleBrowser)}
        >
          {busy ? 'Please wait...' : 'Open Chromium'}
        </button>
        {active && id && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void act(() => api.stopGoogleBrowser(id))}
          >
            Cancel sign-in
          </button>
        )}
        {error && active && (
          <button
            type="button"
            onClick={() => {
              setError(undefined);
              setRefresh((v) => v + 1);
            }}
          >
            Reconnect
          </button>
        )}
      </div>
      {active && (
        <>
          <p className="hint">
            Click the browser, then type normally or paste. On mobile, use the text field below.
            This browser closes after 10 minutes. Other OpenMinutes administrators can see it too.
          </p>
          <div
            className="google-browser-screen"
            tabIndex={0}
            role="application"
            aria-label="Server Chromium browser. Click to focus, type to interact."
            onKeyDown={(event) => {
              const { key, ctrlKey, metaKey, altKey, shiftKey } = event;
              if ((ctrlKey || metaKey) && key.toLowerCase() === 'v') return;
              event.preventDefault();
              if ((ctrlKey || metaKey) && key.toLowerCase() === 'a') {
                send({ type: 'key', key: 'ControlOrMeta+A' });
              } else if (isBrowserKey(key)) {
                send({ type: 'key', key: key === 'Tab' && shiftKey ? 'Shift+Tab' : key });
              } else if (key.length === 1 && !ctrlKey && !metaKey && !altKey) {
                send({ type: 'text', text: key });
              }
            }}
            onPaste={(event) => {
              event.preventDefault();
              const value = event.clipboardData.getData('text');
              if (value) send({ type: 'text', text: value });
            }}
          >
            {state.image && (
              <img
                src={`data:image/jpeg;base64,${state.image}`}
                alt="Live Google sign-in page"
                draggable={false}
                onPointerDown={(event) => {
                  if (event.button !== 0) return;
                  event.preventDefault();
                  event.currentTarget.parentElement?.focus();
                  event.currentTarget.setPointerCapture(event.pointerId);
                  dragging.current = true;
                  lastMove.current = 0;
                  pointer(event, 'down');
                }}
                onPointerMove={(event) => {
                  if (performance.now() - lastMove.current < 50) return;
                  lastMove.current = performance.now();
                  pointer(event, 'move');
                }}
                onPointerUp={(event) => {
                  if (!dragging.current) return;
                  dragging.current = false;
                  pointer(event, 'up');
                }}
                onPointerCancel={(event) => {
                  if (!dragging.current) return;
                  dragging.current = false;
                  pointer(event, 'up');
                }}
              />
            )}
          </div>
          <form
            className="google-browser-text"
            onSubmit={(event) => {
              event.preventDefault();
              if (text) {
                send({ type: 'text', text });
                setText('');
              }
            }}
          >
            <label className="field">
              <span>Text to send to the selected browser field</span>
              <input
                type="password"
                value={text}
                maxLength={1000}
                autoComplete="off"
                onChange={(event) => {
                  setText(event.target.value);
                }}
              />
            </label>
            <button type="submit" disabled={!text}>
              Send text
            </button>
          </form>
          <div className="actions">
            <button
              type="button"
              onClick={() => {
                send({ type: 'key', key: 'Tab' });
              }}
            >
              Tab
            </button>
            <button
              type="button"
              onClick={() => {
                send({ type: 'key', key: 'Enter' });
              }}
            >
              Enter
            </button>
            <button
              type="button"
              onClick={() => {
                send({ type: 'key', key: 'Backspace' });
              }}
            >
              Backspace
            </button>
            <button
              type="button"
              onClick={() => {
                send({ type: 'scroll', deltaY: -500 });
              }}
            >
              Scroll up
            </button>
            <button
              type="button"
              onClick={() => {
                send({ type: 'scroll', deltaY: 500 });
              }}
            >
              Scroll down
            </button>
          </div>
        </>
      )}
    </Panel>
  );
}
