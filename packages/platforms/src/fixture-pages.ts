import { readFileSync } from 'node:fs';

const read = (path: string) => readFileSync(new URL(`../fixtures/${path}`, import.meta.url));

const teamsHosts = new Set(['teams.microsoft.com', 'teams.live.com']);
const teamsPages = [
  'launcher',
  'prejoin',
  'lobby',
  'meeting',
  'blocked',
  'denied',
  'ended',
  'left',
];

/** The fake Meet page with the recorded dialog in its template. */
export const meetFixturePage = (): string =>
  read('meet/index.html')
    .toString('utf8')
    .replace('<!-- dialog-recording.html -->', read('meet/dialog-recording.html').toString('utf8'));

export function fixturePage(url: URL): Buffer | undefined {
  if (url.hostname === 'meet.google.com') return Buffer.from(meetFixturePage());
  if (url.hostname === 'whereby.com') return read('whereby/index.html');
  if (url.hostname === 'login.microsoftonline.com') return read('teams/sign-in.html');
  if (!teamsHosts.has(url.hostname)) return undefined;
  const page = /^\/fixture\/(\w+)$/.exec(url.pathname)?.[1];
  if (page === undefined) return read('teams/launcher.html');
  return teamsPages.includes(page) ? read(`teams/${page}.html`) : undefined;
}
