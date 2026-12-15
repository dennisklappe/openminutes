export const MAX_CONCURRENT_MEETINGS = 10;

const EXPIRY_MARGIN_SECONDS = 600;

// pg-boss has a 24-hour ceiling. Meet joins may include repeated manual interventions;
// the watchdog still enforces the active join and recording deadlines.
export const joinJobExpirySeconds = (
  lobbyTimeoutSeconds: number,
  maxDurationMinutes: number,
  meet: boolean = false,
) => (meet ? 24 * 60 * 60 : lobbyTimeoutSeconds + maxDurationMinutes * 60 + EXPIRY_MARGIN_SECONDS);
