# Meeting lifecycle, skipping and stuck meetings

The status on the meeting page shows where a meeting is and, when it failed, why.

```mermaid
stateDiagram-v2
    [*] --> scheduled: calendar sync or pasted link
    scheduled --> joining: start time reached
    scheduled --> skipped: Don't join
    skipped --> scheduled: Join this meeting
    scheduled --> cancelled: removed from calendar,<br/>or same link already joined
    joining --> in_lobby
    in_lobby --> recording: admitted
    joining --> recording: no lobby
    joining --> failed
    in_lobby --> failed: not admitted in time
    recording --> ended: meeting over, bot alone,<br/>removed or max duration
    recording --> recording: browser crashed,<br/>bot rejoins
    recording --> failed: bot process died
    ended --> processing
    processing --> transcribed
    processing --> failed
    failed --> processing: Re-run transcription
    transcribed --> processing: Re-process
```

| Status                | Meaning                                                               |
| --------------------- | --------------------------------------------------------------------- |
| `scheduled`           | Queued. The join job runs one minute before the start.                |
| `skipped`             | You chose not to join. Tracked, greyed out, never queued.             |
| `cancelled`           | Gone from the calendar, or the bot already joined this link.          |
| `joining`, `in_lobby` | Opening the link or waiting to be admitted.                           |
| `recording`           | Capturing audio and speaker events.                                   |
| `ended`, `processing` | Audio is merged and transcribed, speakers aligned.                    |
| `transcribed`         | Transcript saved. A summary is requested if a provider is configured. |
| `failed`              | Error shown on the meeting page. Audio so far is kept.                |

Phone recordings use the same states, starting in `uploading` and going to `ended` on stop.

## Skipping a meeting

Click the Auto-join pill on an upcoming meeting (in the Upcoming list or on its page):

| Choice                                | Effect                                                                               |
| ------------------------------------- | ------------------------------------------------------------------------------------ |
| Join this meeting                     | The bot joins at the start.                                                          |
| Don't join this meeting               | Skipped, never queued.                                                               |
| Don't join any meeting of this series | For recurring events. All upcoming occurrences are skipped, new ones arrive skipped. |

- The Recent list on the Meetings page only shows meetings the bot joined or tried to join. Skipped and Cancelled are hidden by default: skipped ones sit under Upcoming, and the Status menu above the list can include them. The choice is remembered in this browser, Reset brings back the default.
- A skipped meeting stays tracked (title and time still update) but a sync never queues it, whatever the join rule says.
- Join this meeting reschedules it while the start is ahead. After the start, paste the link into the Join meeting box.
- Skipped series are listed under Settings, Calendar accounts, Recurring meetings the bot skips. Rejoin there or from any occurrence's Auto-join menu.
- Delete is offered only for meetings that have happened: it asks, then bins the meeting for 30 days and stops its share links. See [Archive and bin](archive-and-bin.md).

<details>
<summary>How a series is recognised</summary>

By the recurring event id (`recurringEventId` for Google, `seriesMasterId` for Microsoft). Events without one are single meetings. One series seen through two calendars can carry two ids: skip each.

</details>

## Recording a skipped meeting yourself

A physical meeting is often skipped and then recorded on your phone or imported. Link that recording to the calendar meeting and it gets the title, date, room, company and invitees of the event, and the invitees become its people, as for a meeting the bot joined.

- Record and Import show **Link to a calendar meeting**, a list of skipped, scheduled and past meetings near the recording, the closest one first and preselected when it starts at most 3 hours before or 30 minutes after the recording. Choose **Not linked** to skip it.
- On a recording or import without a calendar meeting, **Link to calendar meeting** in the Details of the meeting page does the same afterwards.
- The recording takes the place of the calendar meeting: the event moves over to the recording and the skipped or scheduled row is removed, so it no longer shows under Upcoming and the bot cannot join it. A sync that sees the event again finds a finished meeting and leaves it alone. The minutes link can be added to that event like for any meeting.
- The title of the event is kept: a linked recording is not retitled from its summary. A title you edited, a company you set and a folder stay yours. Invitees from the event come first, the ones the recording already had are kept.
- Only meetings OpenMinutes stores can be linked: events with a meeting link on a calendar whose join rule lets them in. A meeting the bot joined cannot be linked to a recording, and a recording takes one calendar meeting at a time.
- **Change calendar meeting** on a linked recording moves it to another meeting from the list, which replaces its title, date and invitees (the ones it had are not kept), or lets it go with **Unlink**, which keeps the title, date and invitees. The old event is not put back by the page: a sync places it again if it is still ahead.
- If the meeting was deleted by a sync before you chose it, the recording is saved without the link.

## When the bot cannot get in

Settings, General, Meeting limits sets the lobby wait (default 10 minutes), how long the bot stays alone (default 60 seconds) and its longest stay. If nobody admits the bot in time, the meeting fails with `Nobody admitted the bot within 10 minutes` and the browser closes.

## When the browser crashes

A crashed or frozen meeting page does not end the meeting. The bot starts a fresh browser and joins the same link again, while the audio recording keeps running, so the meeting stays one recording with one transcript. It tries up to 10 times over about 7 minutes (5, 10, 20, 40 seconds, then a minute apart). The status stays `recording` meanwhile.

- It stops trying when the platform says the meeting ended, the bot is denied or blocked, or its sign-in expired. The meeting then ends and the audio so far is transcribed.
- Leaving because the meeting ended, the bot was alone or the maximum duration was reached works as before, the maximum duration counted from the first join.
- A short database outage does not stop the bot: heartbeats and the final status are written again a few seconds later.

## The watchdog

The bot enforces limits itself, but a crashed browser could leave a meeting stuck. So the worker checks every minute, independent of the bot, and fails:

| Situation                                                 | Limit                                            |
| --------------------------------------------------------- | ------------------------------------------------ |
| Joining or in the lobby                                   | Longer than the lobby wait plus 2 minutes        |
| Joining, in the lobby or recording, with no bot heartbeat | 90 seconds (the bot writes one every 15 seconds) |
| Recording                                                 | Longer than the maximum duration plus 10 minutes |

The bot closes its browser at its next heartbeat. Audio so far is kept. The check also runs at worker startup, and a restarting bot fails everything it left running.

## Making room

```mermaid
flowchart TD
    A(["New link or calendar start"]) --> B{"Free slot?"}
    B -->|"yes"| C["Join"]
    B -->|"no"| D{"Bot waiting in a lobby?"}
    D -->|"no"| E["Wait for a free slot"]
    D -->|"yes"| F["Longest waiting bot leaves"]
    F --> G{"Came from the calendar<br/>and not started yet?"}
    G -->|"yes"| H["Queued again"]
    G -->|"no"| I["Failed: Made room for another meeting"]
    F --> C
```

Bots that are recording, admitted or still joining are never sent away. The failed meeting says `Made room for another meeting after waiting N minutes in the lobby`.
