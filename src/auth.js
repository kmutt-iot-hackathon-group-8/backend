import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { createAuthEndpoint } from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";
import { z } from "zod";
import { config } from "./config.js";
import { db } from "./db.js";

const DAY = 24 * 60 * 60;
const NO_TOKENS = { accessToken: null, refreshToken: null, idToken: null, accessTokenExpiresAt: null, refreshTokenExpiresAt: null, scope: null };

function toNames(profile) {
  const words = (profile.name ?? "").trim().split(/\s+/);
  const first = profile.given_name?.trim() || words[0] || profile.email.split("@")[0];
  const last = profile.family_name?.trim() ?? (profile.given_name ? "" : words.slice(1).join(" "));
  return { name: first.slice(0, 100), lname: last.slice(0, 100), image: undefined };
}

const { GOOGLE_CLIENT_ID: clientId, GOOGLE_CLIENT_SECRET: clientSecret } = config;
export const hasGoogle = Boolean(clientId && clientSecret);

// Logs in someone whose password was checked in routes/accounts.js. It has no address, so only this server can call it.
const passwordLogin = {
  id: "password-login",
  endpoints: {
    startSession: createAuthEndpoint({ method: "POST", body: z.object({ userId: z.string() }) }, async (ctx) => {
      const user = await ctx.context.internalAdapter.findUserById(ctx.body.userId);
      const session = await ctx.context.internalAdapter.createSession(ctx.body.userId);
      await setSessionCookie(ctx, { session, user });
      return ctx.json(null);
    }),
  },
};

export const auth = betterAuth({
  baseURL: config.PUBLIC_URL ?? `http://localhost:${config.PORT}`,
  secret: config.AUTH_SECRET,
  database: prismaAdapter(db, { provider: "postgresql" }),
  user: {
    fields: { name: "fname" },
    additionalFields: { lname: { type: "string", required: false, defaultValue: "" } },
  },
  session: { expiresIn: 30 * DAY, disableSessionRefresh: true },
  account: {
    storeStateStrategy: "cookie",
    updateAccountOnSignIn: false,
    accountLinking: {
      // Nobody checks the email of a password account, so it may not be theirs. The same email at Google never opens it.
      // People connect the two themselves, while they're logged in.
      disableImplicitLinking: true,
      allowDifferentEmails: true,
    },
  },
  databaseHooks: {
    // The site only needs to know who it is, so nothing that opens their Google account is saved.
    account: { create: { before: async () => ({ data: NO_TOKENS }) } },
  },
  socialProviders: hasGoogle ? { google: { clientId, clientSecret, prompt: "select_account", mapProfileToUser: toNames } } : {},
  plugins: [passwordLogin],
  onAPIError: { errorURL: "/login" },
  // The limits are in routes/accounts.js. The ones here would count a whole event as one person.
  rateLimit: { enabled: false },
  advanced: { cookiePrefix: "modtap", database: { generateId: "serial" }, ipAddress: { disableIpTracking: true } },
  telemetry: { enabled: false },
});
