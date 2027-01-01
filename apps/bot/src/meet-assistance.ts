import { randomUUID } from 'node:crypto';
import { and, eq, inArray, meetings, type Database } from '@openminutes/db';
import { JOIN_GRACE_MS, type GoogleBrowserInput } from '@openminutes/core';
import {
  detectMeetJoinStage,
  MeetJoinResumed,
  type MeetJoinAssistance,
  type MeetJoinStage,
} from '@openminutes/platforms';
import type { Page } from 'playwright-core';

const MANUAL_MS = 5 * 60_000;

export class MeetAssistance implements MeetJoinAssistance {
  readonly id = randomUUID();
  private mode: 'running' | 'pausing' | 'manual' | 'expired' | 'closed' = 'running';
  private operation: Promise<void> = Promise.resolve();
  private commands: Promise<unknown> = Promise.resolve();
  private deferred:
    | {
        promise: Promise<MeetJoinStage>;
        resolve: (stage: MeetJoinStage) => void;
        reject: (error: Error) => void;
      }
    | undefined;
  private timeout?: ReturnType<typeof setTimeout>;
  private expiresAt: string | null = null;
  private message: string | null = null;

  constructor(
    readonly page: Page,
    private readonly db: Database,
    private readonly meetingId: string,
    private readonly claimedAt: Date,
    private readonly lobbyTimeoutMs: number,
  ) {
    page.once('close', () => {
      this.close();
    });
  }

  private async setDeadline(date: Date): Promise<void> {
    const updated = await this.db
      .update(meetings)
      .set({ joinDeadlineAt: date })
      .where(
        and(
          eq(meetings.id, this.meetingId),
          eq(meetings.claimedAt, this.claimedAt),
          inArray(meetings.status, ['joining', 'in_lobby']),
        ),
      )
      .returning({ id: meetings.id });
    if (!updated.length) throw new Error('This meeting is no longer joining');
  }

  private async gate(): Promise<void> {
    if (this.mode === 'closed') throw new Error('This browser session has closed');
    if (this.deferred) throw new MeetJoinResumed(await this.deferred.promise);
    if (this.mode !== 'running') throw new Error('Manual assistance timed out after 5 minutes');
  }

  private stillPausing(): boolean {
    return this.mode === 'pausing' && !this.page.isClosed();
  }

  private rejectPending(error: Error): void {
    this.deferred?.reject(error);
    this.deferred = undefined;
  }

  async run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.mode !== 'running') await this.gate();
    // No other automatic action may start after a pause request.
    const running = fn();
    this.operation = running.then(
      () => undefined,
      () => undefined,
    );
    try {
      const result = await running;
      if (this.mode !== 'running') await this.gate();
      return result;
    } finally {
      await this.operation;
    }
  }

  private newDeferred() {
    let resolve!: (stage: MeetJoinStage) => void;
    let reject!: (error: Error) => void;
    const promise = new Promise<MeetJoinStage>((ok, fail) => {
      resolve = ok;
      reject = fail;
    });
    // The automatic action may still be in flight when the timer expires.
    void promise.catch(() => undefined);
    return { promise, resolve, reject };
  }

  async pause(reason: string | null = null): Promise<void> {
    if (this.mode !== 'running') throw new Error('The browser is not running automatically');
    this.mode = 'pausing';
    this.deferred = this.newDeferred();
    try {
      await this.setDeadline(new Date(Date.now() + MANUAL_MS + JOIN_GRACE_MS + 30_000));
      await this.operation;
      if (!this.stillPausing()) throw new Error('The browser closed');
      const end = Date.now() + MANUAL_MS;
      await this.setDeadline(new Date(end + JOIN_GRACE_MS));
      if (!this.stillPausing()) throw new Error('The browser closed');
      this.message = reason;
      this.expiresAt = new Date(end).toISOString();
      this.mode = 'manual';
      this.timeout = setTimeout(
        () => {
          this.mode = 'expired';
          this.deferred?.reject(new Error('Manual assistance timed out after 5 minutes'));
        },
        Math.max(0, end - Date.now()),
      );
      this.timeout.unref();
    } catch (error) {
      this.rejectPending(error instanceof Error ? error : new Error(String(error)));
      this.mode = 'closed';
      throw error;
    }
  }

  async waitForHelp(error: unknown): Promise<never> {
    if (this.mode === 'running') {
      await this.pause(error instanceof Error ? error.message : String(error));
    }
    await this.gate();
    throw new Error('Manual assistance did not resume');
  }

  async snapshot() {
    if (this.mode === 'closed' || this.page.isClosed()) throw new Error('Browser is unavailable');
    return {
      id: this.id,
      mode: this.mode,
      expiresAt: this.expiresAt,
      message: this.message,
      suggestion: this.mode === 'manual' ? await detectMeetJoinStage(this.page) : null,
      image: (await this.page.screenshot({ type: 'jpeg', quality: 65, timeout: 5000 })).toString(
        'base64',
      ),
    };
  }

  command<T>(fn: () => Promise<T>): Promise<T> {
    const result = this.commands.then(fn);
    this.commands = result.catch(() => undefined);
    return result;
  }

  async input(input: GoogleBrowserInput): Promise<void> {
    this.assertManual();
    switch (input.type) {
      case 'pointer':
        await this.page.mouse.move(input.x, input.y);
        this.assertManual();
        if (input.action === 'down') await this.page.mouse.down();
        if (input.action === 'up') await this.page.mouse.up();
        break;
      case 'text':
        await this.page.keyboard.insertText(input.text);
        break;
      case 'key':
        await this.page.keyboard.press(input.key);
        break;
      case 'scroll':
        await this.page.mouse.wheel(0, input.deltaY);
        break;
    }
  }

  async resume(stage: MeetJoinStage): Promise<void> {
    this.assertManual();
    if (stage === 'connected') {
      const detected = await detectMeetJoinStage(this.page);
      this.assertManual();
      if (detected === 'prejoin' || detected === 'lobby') {
        throw new Error('The browser is not yet in the meeting');
      }
    }
    await this.page.mouse.up();
    await this.setDeadline(new Date(Date.now() + this.lobbyTimeoutMs + JOIN_GRACE_MS));
    this.assertManual();
    const deferred = this.deferred;
    if (!deferred) throw new Error('The browser is not paused');
    this.deferred = undefined;
    this.mode = 'running';
    this.expiresAt = null;
    this.message = null;
    clearTimeout(this.timeout);
    deferred.resolve(stage);
  }

  complete(): boolean {
    if (this.mode !== 'running') return false;
    this.close();
    return true;
  }

  private assertManual(): void {
    if (this.mode !== 'manual' || !this.expiresAt || Date.now() >= Date.parse(this.expiresAt)) {
      throw new Error('Manual assistance is not active or has timed out');
    }
  }

  close(): void {
    clearTimeout(this.timeout);
    this.mode = 'closed';
    this.deferred?.reject(new Error('This browser session has closed'));
    this.deferred = undefined;
  }
}

export class MeetAssistanceRegistry {
  private sessions = new Map<string, MeetAssistance>();

  set(meetingId: string, session: MeetAssistance): void {
    this.sessions.get(meetingId)?.close();
    this.sessions.set(meetingId, session);
  }

  get(meetingId: string): MeetAssistance | undefined {
    return this.sessions.get(meetingId);
  }

  remove(meetingId: string, session: MeetAssistance): void {
    session.close();
    if (this.sessions.get(meetingId) === session) this.sessions.delete(meetingId);
  }
}
