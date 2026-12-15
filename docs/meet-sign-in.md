# Signing the Meet bot in

About 20 minutes, plus a few days of use for a new account. Optional for Teams-only setups.

## Why it is needed

Google Meet refuses guests from automated browsers on servers (403, "You can't join this video call"), see [troubleshooting](troubleshooting.md#the-status-says-google-meet-refused-the-request-to-join). A bot signed in to a Google account is judged differently. Without one the bot still tries as a guest. Teams is not affected. Verified on real Google Meet on 2026-10-22; Meet changes without notice.

> [!WARNING]
> Use a dedicated account that exists only for the bot, never your own. Google may lock an account that acts like a bot, and automating a Google account can break the Google Terms of Service. That risk is yours.

## Steps

1. Create a Google account just for the bot. Its name is what others see (for example `OpenMinutes Notetaker`). Set the account language to English: the bot currently recognizes English Meet controls and messages, and other languages may prevent it from joining or detecting the lobby.
2. Add a recovery phone number, optionally 2-step verification, and use it for a few days (Gmail, a Meet call) before automating.
3. Settings, Google Meet sign-in, Open Chromium. Sign in with the bot account directly in the embedded server browser, including any verification Google requests. Wait for the signed-in Google Account or Meet page to load. The session is saved encrypted automatically; no script or JSON import is needed.
4. Optionally save email and password for automatic sign-in when the session expires. With an authenticator app, add the Authenticator secret too (the setup key next to the QR code). If the server browser cannot sign in, use a session file, below.
5. Test: paste a Meet link into Join meeting and admit the bot. The page shows Signed in and the status reaches recording.
6. Keep "Email me when the session fails or is about to run out" on and fill in your address under Settings, Email.

Organisations that only admit members: invite the bot account by email.

## Interactive server browser

Click or drag on the browser image, then type or paste normally. On mobile, select the browser field, enter text in the masked text box below, and press Send text. Tab, Enter, Backspace and scroll buttons are also available.

The browser runs inside the bot container on its existing virtual display. It closes after a successful sign-in, cancellation, or 10 minutes. Reopening the settings page reconnects to an active browser. Screenshots and typed text are transmitted to the browser but are not saved by OpenMinutes; only the resulting session is stored, encrypted with `OPENMINUTES_SECRET`. Use HTTPS for the web application. All signed-in OpenMinutes administrators can view and control the same browser and access the bot's network, so only grant trusted people administrator access and never use a personal account.

Compose connects web and bot over a dedicated internal browser network, with the bot listening only on its address on that network. Do not publish this port, a debugging port, or the virtual display to the internet. Requests between web and bot are authenticated using a key derived from `OPENMINUTES_SECRET`; browser access uses the normal OpenMinutes administrator sign-in, not API keys. Outside Compose, the bot listens on `OPENMINUTES_BROWSER_HOST` (default `127.0.0.1`) and `OPENMINUTES_BROWSER_PORT` (default `3001`). If web and bot run on different hosts, set the bot's host to a private interface and `OPENMINUTES_BOT_BROWSER_URL` on web to that private address; keep the port inaccessible from untrusted networks. The bot needs Chromium and a display, as provided by the bot image.

Google can still refuse a datacenter browser or request extra verification. This feature does not bypass those checks; the local session-file method remains available.

## Assisting a meeting join

Under Settings, Google Meet sign-in, enable **Google Meet join assistance** to show the server browser on each new Google Meet's meeting page while the bot is joining. It is off by default; changing it does not affect a join already in progress.

Select **Stop bot and take control** and wait for the bot to pause before interacting. Each pause gives you five minutes, starting once the bot has stopped; the join fails if that time runs out. After helping, choose whether the browser is on the prejoin page, in the lobby, or already in the meeting, then resume the bot. The displayed suggestion may be uncertain: check the browser before choosing. You can pause and resume again if needed. If the automatic join encounters an error, the page remains available for five minutes for diagnosis. The browser disappears when the bot joins and recording begins.

The job queue has an overall 24-hour limit for the join and recording combined, independent of the five-minute limit for each intervention. Meetings queued before this upgrade retain their earlier queue time limit; reschedule them to use the new limit.

All signed-in administrators can see and control this browser, including any account or meeting information shown in it. API keys cannot access it. Use HTTPS and grant administrator access only to trusted people. The bot's microphone safety controls still apply; do not enter sensitive personal account details.

This feature adds a database migration. Back up before upgrading; rolling back to an older version requires restoring that backup, see [upgrading](upgrading.md).

## Session file (when email and password is not enough)

Do this on a computer with a display, not the server. Needs Node.js 22 and Chrome, Edge or Playwright Chromium.

1. Run `pnpm install` here, or `npm install playwright-core` in an empty folder with `scripts/google-login.mjs` copied there.
2. Run `node scripts/google-login.mjs` (`--channel msedge` or `--channel chromium` for another browser).
3. Sign in with the bot account in the window that opens. It closes itself and writes `google-session.json`.
4. Settings, Google Meet sign-in: import the file, then delete it. It is stored encrypted with `OPENMINUTES_SECRET`. Remove session signs the bot out, so it joins as a guest.

## How the session is kept

```mermaid
flowchart TD
    A["Sign in in the server browser,<br/>import a session file,<br/>or save email and password"] --> B(["Session stored encrypted"])
    B --> C["Daily keep-alive:<br/>open a Google page headless"]
    C --> D{"Still signed in?"}
    D -->|"yes"| E["Store refreshed cookies"]
    D -->|"no"| F{"Password saved?"}
    F -->|"yes"| G["Sign in again"]
    F -->|"no"| H["Session expired:<br/>Meet joins fail, alert email"]
    G -->|"challenge it cannot pass"| H
    G --> E
    J["Meet join finds the bot signed out"] --> F
```

With a saved password, a join that finds the bot signed out signs in and retries once.

- Daily keep-alive opens a Google page headless and stores the refreshed cookies.
- Without a saved password an expired session stays expired until you sign in in the server browser or import a file.
- The owner address gets an email when the keep-alive fails, the bot is signed out for good, a join fails because of the session, or the earliest cookie ends within 72 hours. At most one per day.

Trade-offs of saving the password:

- Password and authenticator secret are encrypted, never shown, but whoever has the database and `OPENMINUTES_SECRET` can read them.
- With the authenticator secret saved next to the password, 2-step verification no longer protects against a server leak. Leave it out if you have no 2-step verification.
- A data center sign-in may trigger a challenge. The bot then shows Needs attention with the reason and emails you.

## Session status

| State             | Meaning                                                                                                             |
| ----------------- | ------------------------------------------------------------------------------------------------------------------- |
| No Google account | The bot joins Meet as a guest                                                                                       |
| Signed in         | The sign-in cookies have not run out (checked offline)                                                              |
| Signed out        | Cookies ran out or a join found the bot signed out. Meet meetings fail with "The Google session of the bot expired" |

A new file, a successful keep-alive or an automatic sign-in clears it.

## When signed in

- The bot opens the Meet link with the session. Others see the Google account name, so the Bot identity display name applies to guests only.
- With Join now (host's organisation admits the account) it joins at once; with Ask to join it waits in the lobby like a guest.
- It mutes the microphone, and the camera unless you set a camera image.

## When it fails

- "The Google session of the bot expired": open the server browser and sign in again, or run the local script and import the new file.
- "Google Meet refused the request to join": check the account can join the same meeting in a normal browser and has no pending security prompt.
- Nothing happens after import: the file must be a storage state with Google sign-in cookies. The import says what is missing.

<details>
<summary>What the real flow looks like (live test, fresh Gmail account)</summary>

- Sign-in asked only for the password, then a skippable "Set a home address" page. A new account may get a phone challenge, especially from a datacenter.
- Prejoin shows the account name and one button: `Ask to join`, or `Join now` when the host's organisation admits the account.
- In the lobby chat is disabled. The host sees "1 guest waiting" and presses `Admit`.
- In the call the bot's tile carries the account name, not the Settings display name.
- With the calendar rule "Only meetings I organize" the bot joined about a minute before the start.
- Meet may redirect to `meet.google.com/meet/abc-defg-hij`: paste the short link.
- The authenticator code step has not been run against real Google: report what you see if it fails.

</details>

Maintainers: the live test procedure is in `docs/maintainers.md` in the repository.
