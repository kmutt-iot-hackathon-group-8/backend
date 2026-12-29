import { z } from "zod";

const optional = z.string().trim().transform((value) => value || undefined).optional();

const schema = z.object({
  DATABASE_URL: z.string().min(1),
  DEVICE_KEY: z.string().min(12),
  PORT: z.coerce.number().default(3000),
  BOX_TIMEOUT_SECONDS: z.coerce.number().default(20),
  EVENT_TIMEZONE: z.string().default("Asia/Bangkok"),
  // Signs the login cookies.
  AUTH_SECRET: z.string().min(32),
  GOOGLE_CLIENT_ID: optional,
  GOOGLE_CLIENT_SECRET: optional,
  RESEND_API_KEY: optional,
  MAIL_FROM: z.string().default("ModTap <noreply@oakar.dev>"),
  MAIL_REPLY_TO: z.string().default("me@oakar.dev"),
  // Who hears about it when a request fails on the server.
  ALERT_EMAIL: optional,
  PUBLIC_URL: optional,
  WEB_DIST: optional,
  TRUST_PROXY: z.coerce.number().default(0),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  console.error("Settings missing or wrong (see .env.example):");
  for (const issue of parsed.error.issues) console.error(`  ${issue.path.join(".")}: ${issue.message}`);
  process.exit(1);
}

export const config = parsed.data;
