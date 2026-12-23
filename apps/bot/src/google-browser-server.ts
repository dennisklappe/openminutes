import { timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { googleBrowserInput, googleBrowserToken } from '@openminutes/core';
import { z } from 'zod';
import type { GoogleBrowserLogin } from './google-browser-login.js';

const command = z.object({
  id: z.uuid(),
  input: googleBrowserInput.optional(),
});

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

export function googleBrowserServer(login: GoogleBrowserLogin, secret: string) {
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
