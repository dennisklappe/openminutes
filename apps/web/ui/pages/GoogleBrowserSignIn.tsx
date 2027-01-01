import { useEffect, useRef, useState } from 'react';
import type { GoogleBrowserInput, GoogleBrowserState } from '@openminutes/core';
import type { GoogleSessionDto } from '../../src/dto.js';
import { api, errorMessage } from '../api.js';
import { BrowserScreen } from '../BrowserScreen.js';
import { Panel } from '../Panel.js';

export function GoogleBrowserSignIn({
  onChanged,
}: {
  onChanged: (next: GoogleSessionDto) => void;
}) {
  const [state, setState] = useState<GoogleBrowserState>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const commands = useRef(Promise.resolve());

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
          <BrowserScreen
            image={state.image}
            enabled
            send={send}
            label="Server Chromium browser. Click to focus, type to interact."
          />
        </>
      )}
    </Panel>
  );
}
