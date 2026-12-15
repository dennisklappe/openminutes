import { useEffect, useRef, useState } from 'react';
import type { GoogleBrowserInput } from '@openminutes/core';
import { api, ApiError, errorMessage, type MeetBrowserState, type MeetJoinStage } from '../api.js';
import { BrowserScreen } from '../BrowserScreen.js';
import { Panel } from '../Panel.js';

const stages: Record<MeetJoinStage, string> = {
  prejoin: 'Prejoin page',
  lobby: 'Waiting for admission',
  connected: 'Already in the meeting',
};

export function MeetJoinAssistance({ meetingId }: { meetingId: string }) {
  const [state, setState] = useState<MeetBrowserState>();
  const [enabled, setEnabled] = useState(false);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [stage, setStage] = useState<MeetJoinStage | ''>('');
  const [clock, setClock] = useState(Date.now());
  const commands = useRef(Promise.resolve());

  useEffect(() => {
    let disposed = false;
    let timer: ReturnType<typeof setTimeout>;
    void api.googleSession().then(
      (settings) => {
        if (!disposed) setEnabled(settings.joinAssistance);
      },
      (failure: unknown) => {
        if (!disposed) setError(errorMessage(failure));
      },
    );
    const poll = async () => {
      try {
        const next = await api.meetBrowser(meetingId);
        if (!disposed) {
          setState(next);
          setClock(Date.now());
        }
      } catch (failure) {
        if (!disposed) {
          if (failure instanceof ApiError && failure.status === 404) setState(undefined);
          else setError(errorMessage(failure));
        }
      }
      if (!disposed) timer = setTimeout(() => void poll(), 750);
    };
    void poll();
    return () => {
      disposed = true;
      clearTimeout(timer);
    };
  }, [meetingId]);

  const action = async (
    command: { action: 'pause' } | { action: 'resume'; stage: MeetJoinStage },
  ) => {
    if (!state) return;
    setBusy(true);
    setError(undefined);
    try {
      await commands.current;
      await api.meetBrowserCommand(meetingId, { id: state.id, ...command });
      setState(await api.meetBrowser(meetingId));
      setStage('');
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  };
  const send = (input: GoogleBrowserInput) => {
    if (!state || state.mode !== 'manual' || busy) return;
    commands.current = commands.current
      .then(() => api.meetBrowserCommand(meetingId, { id: state.id, action: 'input', input }))
      .then(() => undefined)
      .catch((failure: unknown) => {
        setError(errorMessage(failure));
      });
  };
  const manual = state?.mode === 'manual';
  const remaining = state?.expiresAt
    ? Math.max(0, Math.ceil((Date.parse(state.expiresAt) - clock) / 1000))
    : 0;
  if (!state && !enabled) return null;
  if (!state) {
    return (
      <Panel
        title="Help the bot join Google Meet"
        notice={error ? { ok: false, text: error } : undefined}
      >
        <p>Waiting for the bot browser...</p>
      </Panel>
    );
  }
  return (
    <Panel
      title="Help the bot join Google Meet"
      description="The server browser is visible to other administrators. Pause the bot before interacting."
      notice={error ? { ok: false, text: error } : undefined}
    >
      <>
        {state.message && <p role="status">{state.message}</p>}
        <p role="status">
          {manual
            ? `Manual control: ${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, '0')} remaining.`
            : state.mode === 'pausing'
              ? 'Waiting for the bot to pause...'
              : 'The bot is joining automatically.'}
        </p>
        <div className="actions">
          {!manual && (
            <button
              type="button"
              disabled={busy || state.mode !== 'running'}
              onClick={() => void action({ action: 'pause' })}
            >
              Stop bot and take control
            </button>
          )}
        </div>
        <BrowserScreen
          image={state.image}
          enabled={manual && !busy}
          send={send}
          label="Live Google Meet join browser"
        />
        {manual && (
          <>
            <p>Each intervention lasts up to five minutes. The attempt fails if time runs out.</p>
            <p>
              {state.suggestion
                ? `Suggested stage: ${stages[state.suggestion]}.`
                : 'The current stage could not be detected.'}
            </p>
            <label className="field">
              <span>Where should the bot resume?</span>
              <select
                value={stage}
                onChange={(event) => {
                  setStage(event.target.value as MeetJoinStage | '');
                }}
              >
                <option value="">Choose a stage</option>
                {Object.entries(stages).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className="primary"
              disabled={busy || !stage}
              onClick={() => {
                if (stage) void action({ action: 'resume', stage });
              }}
            >
              Resume bot
            </button>
          </>
        )}
      </>
    </Panel>
  );
}
