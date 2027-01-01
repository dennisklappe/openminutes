import { timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { googleBrowserInput, googleBrowserToken } from '@openminutes/core';
import { z } from 'zod';
import type { GoogleBrowserLogin } from './google-browser-login.js';
import type { MeetAssistanceRegistry } from './meet-assistance.js';

const command = z.object({
  id: z.uuid(),
  input: googleBrowserInput.optional(),
});
const meetCommand = z.discriminatedUnion('action', [
  z.object({ id: z.uuid(), action: z.literal('pause') }),
  z.object({
    id: z.uuid(),
    action: z.literal('resume'),
    stage: z.enum(['prejoin', 'lobby', 'connected']),
  }),
  z.object({ id: z.uuid(), action: z.literal('input'), input: googleBrowserInput }),
]);

async function readBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    const buffer = Buffer.from(chunk);
    bytes += buffer.length;
    if (bytes > 8192) throw new Error('Browser command is too large');
    chunks.push(buffer);
  }
  return JSON.parse(Buffer.concat(chunks).toString()) as unknown;
}

export function googleBrowserServer(
  login: GoogleBrowserLogin,
  secret: string,
  meetings?: MeetAssistanceRegistry,
) {
  const expected = Buffer.from(`Bearer ${googleBrowserToken(secret)}`);
  return createServer((req, res) => {
    void handle(req, res);
  });
  async function handle(req: IncomingMessage, res: ServerResponse) {
    res.setHeader('content-type', 'application/json');
    res.setHeader('cache-control', 'no-store');
    const send = (status: number, body: unknown) => {
      res.writeHead(status);
      res.end(JSON.stringify(body));
    };
    const token = Buffer.from(req.headers.authorization ?? '');
    if (token.length !== expected.length || !timingSafeEqual(token, expected)) {
      send(401, { error: 'Not authorized' });
      return;
    }
    const meetPath = /^\/meet-browser\/([0-9a-f-]+)$/i.exec(req.url ?? '');
    if (meetPath && z.uuid().safeParse(meetPath[1]).success && meetings) {
      const meetingId = meetPath[1];
      if (!meetingId) {
        send(404, { error: 'Not found' });
        return;
      }
      const session = meetings.get(meetingId);
      if (!session) {
        send(404, { error: 'No active browser for this meeting' });
        return;
      }
      try {
        if (req.method === 'GET') {
          await session.command(async () => {
            if (meetings.get(meetingId) !== session) {
              send(409, { error: 'Browser session changed' });
              return;
            }
            send(200, await session.snapshot());
          });
        } else if (req.method === 'POST') {
          const parsed = meetCommand.safeParse(await readBody(req).catch(() => undefined));
          if (!parsed.success) {
            send(400, { error: 'Invalid browser command' });
            return;
          }
          const body = parsed.data;
          await session.command(async () => {
            if (meetings.get(meetingId) !== session || session.id !== body.id) {
              send(409, { error: 'Browser session changed' });
              return;
            }
            if (body.action === 'pause') await session.pause();
            else if (body.action === 'resume') await session.resume(body.stage);
            else await session.input(body.input);
            send(200, { ok: true });
          });
        } else send(405, { error: 'Method not allowed' });
      } catch (error) {
        console.error('Meeting browser request failed', error);
        send(409, { error: error instanceof Error ? error.message : 'Browser command failed' });
      }
      return;
    }
    if (req.url !== '/google-browser') {
      send(404, { error: 'Not found' });
      return;
    }
    try {
      if (req.method === 'GET') {
        send(200, await login.run(() => login.snapshot()));
      } else if (req.method === 'POST') {
        send(200, await login.run(() => login.start()));
      } else if (req.method === 'PUT' || req.method === 'DELETE') {
        let body: z.infer<typeof command>;
        try {
          body = command.parse(await readBody(req));
          if (req.method === 'PUT' && !body.input) throw new Error('Missing input');
        } catch {
          send(400, { error: 'Invalid browser command' });
          return;
        }
        await login.run(async () => {
          if (!login.matches(body.id)) {
            send(409, { error: 'This browser session is no longer active' });
          } else if (req.method === 'DELETE') {
            send(200, await login.finish());
          } else if (body.input) {
            await login.input(body.input);
            send(200, { ok: true });
          }
        });
      } else {
        send(405, { error: 'Method not allowed' });
      }
    } catch (error) {
      console.error('Google browser request failed', error);
      send(502, { error: 'The browser command failed. Refresh the browser session.' });
    }
  }
}
