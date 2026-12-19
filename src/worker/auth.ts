// Optional passwordless sign-in for Cloudpost watches: one-time email links
// and device passkeys via self-hosted Better Auth on Cloudpost's D1 database.
import { betterAuth } from "better-auth";
import { magicLink } from "better-auth/plugins";
import { passkey } from "@better-auth/passkey";
import type { D1Database } from "@cloudflare/workers-types";
import type { Env } from "./env.ts";

const DEFAULT_EMAIL_FROM = "cloudpost@forms.mistystep.io";
const PASSKEY_DOMAIN = "@passkey.invalid";
const FRESH_PREFIX = "new:";

export type AuthMailSender = (to: string, link: string) => Promise<unknown>;

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/** Visible email address, or null for accounts created with a passkey alone. */
export function displayEmail(email: string): string | null {
  return email.endsWith(PASSKEY_DOMAIN) ? null : email;
}

/** Whether optional sign-in and email sign-in links are available here. */
export function signInStatus(env: Env) {
  const on = Boolean(env.DB && env.BETTER_AUTH_SECRET);
  const sender = env.EMAIL ?? env.FEEDBACK_MAIL;
  const from = env.EMAIL_FROM || DEFAULT_EMAIL_FROM;
  return {
    on,
    email: Boolean(on && sender && from),
  };
}

function defaultMail(env: Env): AuthMailSender {
  const sender = env.EMAIL ?? env.FEEDBACK_MAIL;
  const from = env.EMAIL_FROM || DEFAULT_EMAIL_FROM;
  return async (to, link) => {
    if (!sender) throw new Error("Email sending is not configured.");
    const safeLink = escapeHtml(link);
    await sender.send({
      from: { email: from, name: "Cloudpost" },
      to,
      subject: "Your Cloudpost sign-in link",
      text: [
        "Open this link to sign in to Cloudpost and manage your followed counties and commitments.",
        "It works once and expires in ten minutes.",
        "",
        link,
        "",
        "Reading Cloudpost never requires an account. If you didn't request this link, you can ignore this email.",
      ].join("\n"),
      html: [
        "<p>Open this link to sign in to Cloudpost and manage your followed counties and commitments. It works once and expires in ten minutes.</p>",
        `<p><a href="${safeLink}">Sign in to Cloudpost</a></p>`,
        "<p>Reading Cloudpost never requires an account. If you didn't request this link, you can ignore this email.</p>",
      ].join(""),
    });
  };
}

export function createAuth(
  env: Env,
  origin: string,
  arrives = origin,
  mail: AuthMailSender = defaultMail(env),
) {
  return betterAuth({
    // Better Auth accepts a Cloudflare D1Database instance directly.
    database: env.DB as unknown as Parameters<typeof betterAuth>[0]["database"],
    secret: env.BETTER_AUTH_SECRET,
    baseURL: origin,
    trustedOrigins: [...new Set([origin, arrives])],
    basePath: "/api/auth",
    session: { expiresIn: 60 * 60 * 24 * 90, updateAge: 60 * 60 * 24 },
    rateLimit: { enabled: true, storage: "database" },
    advanced: { ipAddress: { ipAddressHeaders: ["cf-connecting-ip"] } },
    telemetry: { enabled: false },
    plugins: [
      magicLink({
        expiresIn: 600,
        storeToken: "hashed",
        rateLimit: { window: 60, max: 3 },
        sendMagicLink: async ({ email, url }) => {
          await mail(email, url);
        },
      }),
      passkey({
        rpID: new URL(origin).hostname,
        rpName: "Cloudpost",
        registration: {
          requireSession: false,
          resolveUser: () => ({
            id: FRESH_PREFIX + crypto.randomUUID(),
            name: "Cloudpost reader",
          }),
          afterVerification: async ({ ctx, user }) => {
            if (!user.id.startsWith(FRESH_PREFIX)) return;
            const created = await ctx.context.internalAdapter.createUser(
              {
                name: "",
                email: crypto.randomUUID() + PASSKEY_DOMAIN,
                emailVerified: false,
              },
              { method: "passkey" },
            );
            return { userId: created.id };
          },
        },
      }),
    ],
  });
}

export type CloudpostAuth = ReturnType<typeof createAuth>;

const instances = new WeakMap<D1Database, Map<string, CloudpostAuth>>();

export function authFor(request: Request, env: Env): CloudpostAuth {
  if (!env.DB || !env.BETTER_AUTH_SECRET) {
    throw new Error("Sign-in is not configured.");
  }
  const arrives = new URL(request.url).origin;
  const origin = env.ORIGIN || arrives;
  let byOrigin = instances.get(env.DB);
  if (!byOrigin) {
    byOrigin = new Map();
    instances.set(env.DB, byOrigin);
  }
  const key = origin + "|" + arrives;
  let instance = byOrigin.get(key);
  if (!instance) {
    instance = createAuth(env, origin, arrives);
    byOrigin.set(key, instance);
  }
  return instance;
}
