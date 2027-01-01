import { baseEnvSchema, parseEnv } from '@openminutes/core';
import { z } from 'zod';

const botEnvSchema = baseEnvSchema.extend({
  OPENMINUTES_BROWSER_PORT: z.coerce.number().int().min(1).max(65535).default(3001),
  OPENMINUTES_BROWSER_HOST: z.string().min(1).default('127.0.0.1'),
  OPENMINUTES_CHROMIUM_ARGS: z
    .string()
    .default('[]')
    .transform((value) => z.array(z.string()).parse(JSON.parse(value))),
  OPENMINUTES_SEGMENT_SECONDS: z.coerce.number().int().positive().default(3600),
});

export type BotEnv = z.infer<typeof botEnvSchema>;

export const loadBotEnv = (): BotEnv => parseEnv(botEnvSchema);
