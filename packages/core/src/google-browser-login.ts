import { createHmac } from 'node:crypto';
import { z } from 'zod';

export const googleBrowserToken = (secret: string) =>
  createHmac('sha256', secret).update('openminutes:google-browser-login').digest('hex');

export const googleBrowserInput = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('pointer'),
    action: z.enum(['down', 'up', 'move']),
    x: z.number().int().min(0).max(1279),
    y: z.number().int().min(0).max(719),
  }),
  z.object({ type: z.literal('text'), text: z.string().min(1).max(1000) }),
  z.object({
    type: z.literal('key'),
    key: z.enum([
      'Enter',
      'Tab',
      'Shift+Tab',
      'Backspace',
      'Delete',
      'Escape',
      'ArrowLeft',
      'ArrowRight',
      'ArrowUp',
      'ArrowDown',
      'Home',
      'End',
      'ControlOrMeta+A',
    ]),
  }),
  z.object({
    type: z.literal('scroll'),
    deltaY: z.number().int().min(-720).max(720),
  }),
]);

export type GoogleBrowserInput = z.infer<typeof googleBrowserInput>;

export interface GoogleBrowserState {
  id: string | null;
  status: 'idle' | 'active' | 'completed' | 'failed';
  message: string;
  expiresAt: string | null;
  /** JPEG data, never persisted. */
  image?: string;
}
