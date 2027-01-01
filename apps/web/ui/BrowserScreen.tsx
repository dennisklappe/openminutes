import { useRef, useState, type PointerEvent } from 'react';
import type { GoogleBrowserInput } from '@openminutes/core';
import './pages/google-browser.css';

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

export function BrowserScreen({
  image,
  enabled,
  send,
  label,
}: {
  image?: string | null | undefined;
  enabled: boolean;
  send: (input: GoogleBrowserInput) => void;
  label: string;
}) {
  const [text, setText] = useState('');
  const dragging = useRef(false);
  const lastMove = useRef(0);
  const pointer = (event: PointerEvent<HTMLImageElement>, action: 'down' | 'up' | 'move') => {
    if (!enabled) return;
    const rect = event.currentTarget.getBoundingClientRect();
    send({
      type: 'pointer',
      action,
      x: Math.min(1279, Math.max(0, Math.floor(((event.clientX - rect.left) * 1280) / rect.width))),
      y: Math.min(719, Math.max(0, Math.floor(((event.clientY - rect.top) * 720) / rect.height))),
    });
  };
  return (
    <>
      <div
        className="google-browser-screen"
        tabIndex={enabled ? 0 : -1}
        role="application"
        aria-label={label}
        onKeyDown={(event) => {
          if (!enabled) return;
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
          if (!enabled) return;
          event.preventDefault();
          const value = event.clipboardData.getData('text');
          if (value) send({ type: 'text', text: value });
        }}
      >
        {image && (
          <img
            src={`data:image/jpeg;base64,${image}`}
            alt={label}
            draggable={false}
            onPointerDown={(event) => {
              if (!enabled || event.button !== 0) return;
              event.preventDefault();
              event.currentTarget.parentElement?.focus();
              event.currentTarget.setPointerCapture(event.pointerId);
              dragging.current = true;
              lastMove.current = 0;
              pointer(event, 'down');
            }}
            onPointerMove={(event) => {
              if (!enabled || performance.now() - lastMove.current < 50) return;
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
      {enabled && (
        <>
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
            {(['Tab', 'Enter', 'Backspace'] as const).map((key) => (
              <button
                key={key}
                type="button"
                onClick={() => {
                  send({ type: 'key', key });
                }}
              >
                {key}
              </button>
            ))}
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
    </>
  );
}
