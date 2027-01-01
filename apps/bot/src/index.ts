import { JobQueue, MAX_CONCURRENT_MEETINGS, LocalStorage, SettingsStore } from '@openminutes/core';
import { createDatabase, migrateOnStartup } from '@openminutes/db';
import { chromium } from 'playwright-core';
import { loadBotEnv } from './env.js';
import { runGoogleKeepAlive } from './google-keepalive.js';
import { FINGERPRINT_ARGS, launchHeadless } from './google-browser.js';
import { runMicrosoftKeepAlive } from './microsoft-keepalive.js';
import { runMeeting } from './session.js';
import { registerOpenSegments } from './recovery.js';
import { failInterruptedMeetings } from './slots.js';
import { GoogleBrowserLogin } from './google-browser-login.js';
import { googleBrowserServer } from './google-browser-server.js';
import { MeetAssistanceRegistry } from './meet-assistance.js';

const KEEPALIVE_CRON = '41 4 * * *';
const MICROSOFT_KEEPALIVE_CRON = '53 4 * * *';

const env = loadBotEnv();
const { db, pool } = createDatabase(env.DATABASE_URL);
await migrateOnStartup(pool);

const queue = await JobQueue.start(env.DATABASE_URL);
const deps = {
  db,
  queue,
  env,
  settings: new SettingsStore(db, env.OPENMINUTES_SECRET),
  storage: new LocalStorage(env.OPENMINUTES_DATA_DIR),
  meetAssistance: new MeetAssistanceRegistry(),
};
const browserLogin = new GoogleBrowserLogin(deps.settings, () =>
  chromium.launch({
    headless: false,
    args: [...FINGERPRINT_ARGS, ...env.OPENMINUTES_CHROMIUM_ARGS],
  }),
);
const browserServer = googleBrowserServer(
  browserLogin,
  env.OPENMINUTES_SECRET,
  deps.meetAssistance,
);
browserServer.listen(env.OPENMINUTES_BROWSER_PORT, env.OPENMINUTES_BROWSER_HOST);

const interrupted = await failInterruptedMeetings(db);
if (interrupted.length > 0) {
  const recovered = await registerOpenSegments(db, env.OPENMINUTES_DATA_DIR, interrupted);
  console.log(
    `marked ${interrupted.length} interrupted meetings as failed, recovered ${recovered} audio files`,
  );
}

await queue.work('meeting.join', (payload) => runMeeting(deps, payload), {
  concurrency: MAX_CONCURRENT_MEETINGS,
});
await queue.work('bot.google-keepalive', () =>
  runGoogleKeepAlive({ settings: deps.settings, queue, launch: launchHeadless(env) }),
);
await queue.schedule('bot.google-keepalive', KEEPALIVE_CRON, {});
await queue.work('bot.microsoft-keepalive', () =>
  runMicrosoftKeepAlive({ settings: deps.settings, queue, launch: launchHeadless(env) }),
);
await queue.schedule('bot.microsoft-keepalive', MICROSOFT_KEEPALIVE_CRON, {});
console.log('bot ready');

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    browserServer.close();
    void Promise.all([
      browserLogin
        .run(() => browserLogin.finish())
        .catch((error: unknown) => {
          console.error('Google sign-in cleanup failed', error);
        }),
      queue.stop(),
    ]).then(() => pool.end());
  });
}
