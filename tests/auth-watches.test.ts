import { Database } from "bun:sqlite";
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, test } from "bun:test";
import type { D1Database, SendEmail } from "@cloudflare/workers-types";
import type { EvidenceEntry } from "../src/shared/types.ts";
import { displayEmail } from "../src/worker/auth.ts";
import { handleRequest, type Env } from "../src/worker/index.ts";
import { sendDueDigests } from "../src/worker/watches.ts";

const ORIGIN = "https://cloudpost.test";

interface SentMessage {
  from: { email: string; name?: string } | string;
  to: string | string[];
  subject: string;
  text?: string;
  html?: string;
}

function createMigratedD1(): { db: D1Database; sqlite: Database } {
  const sqlite = new Database(":memory:");
  const migrationDir = new URL("../migrations/", import.meta.url);
  for (const file of readdirSync(migrationDir).sort()) {
    if (!file.endsWith(".sql")) continue;
    sqlite.exec(readFileSync(new URL(file, migrationDir), "utf8"));
  }

  const run = <T = Record<string, unknown>>(sql: string, args: unknown[]) => {
    const stmt = sqlite.query(sql);
    const results = stmt.all(...(args as never[])) as T[];
    const changes = Number(
      (sqlite.query("SELECT changes() AS n").get() as { n: number } | null)?.n ?? 0,
    );
    return {
      results,
      success: true as const,
      meta: {
        duration: 0,
        size_after: 0,
        rows_read: results.length,
        rows_written: changes,
        last_row_id: 0,
        changed_db: changes > 0,
        changes,
      },
    };
  };

  const makeStmt = (sql: string, args: unknown[] = []) => ({
    bind: (...next: unknown[]) => makeStmt(sql, next),
    first: async <T = unknown>(col?: string): Promise<T | null> => {
      const row = sqlite.query(sql).get(...(args as never[])) as Record<string, unknown> | null;
      if (!row) return null;
      return (col ? (row[col] ?? null) : row) as T | null;
    },
    all: async <T = Record<string, unknown>>() => run<T>(sql, args),
    run: async <T = Record<string, unknown>>() => run<T>(sql, args),
    raw: async () => [],
  });

  const db = {
    prepare: (sql: string) => makeStmt(sql),
    exec: async (sql: string) => {
      sqlite.exec(sql);
      return { count: 1, duration: 0 };
    },
    batch: async (list: ReturnType<typeof makeStmt>[]) => Promise.all(list.map((s) => s.all())),
  } as unknown as D1Database;

  return { db, sqlite };
}

function createTestSite() {
  const inbox: SentMessage[] = [];
  const { db, sqlite } = createMigratedD1();
  const env: Env = {
    DB: db,
    BETTER_AUTH_SECRET: "k7Qm2xV9pL4tR8wZ1nB6cY3hJ5dF0gSaUeXoIrTyWv",
    EMAIL: {
      send: async (message: SentMessage) => {
        inbox.push(message);
      },
    } as unknown as SendEmail,
    EMAIL_FROM: "cloudpost@forms.mistystep.io",
    ORIGIN,
  };

  function browser(id: string) {
    let cookie = "";
    const ip = `203.0.113.${id.charCodeAt(0)}`;

    async function send(
      path: string,
      method = "GET",
      data?: unknown,
      originHeader: string | null = ORIGIN,
    ) {
      const headers = new Headers({
        "cf-connecting-ip": ip,
      });
      if (originHeader) headers.set("origin", originHeader);
      if (cookie) headers.set("cookie", cookie);
      if (data !== undefined) headers.set("content-type", "application/json");

      const response = await handleRequest(
        new Request(ORIGIN + path, {
          method,
          redirect: "manual",
          headers,
          body: data !== undefined ? JSON.stringify(data) : undefined,
        }),
        env,
      );

      const getSetCookie = (response.headers as Headers & { getSetCookie?: () => string[] })
        .getSetCookie;
      const setCookies = getSetCookie ? getSetCookie.call(response.headers) : [];
      for (const raw of setCookies) {
        const [pair] = raw.split(";");
        const name = pair.split("=")[0];
        const kept = cookie
          .split("; ")
          .filter((entry) => entry && !entry.startsWith(name + "="));
        if (!/Max-Age=0/i.test(raw)) kept.push(pair);
        cookie = kept.join("; ");
      }
      return response;
    }

    async function json<T = Record<string, unknown>>(path: string, method = "GET", data?: unknown) {
      const response = await send(path, method, data);
      return (await response.json()) as T;
    }

    async function signIn(email: string, callbackURL = "/?follow=saved") {
      const requested = await send("/api/auth/sign-in/magic-link", "POST", {
        email,
        callbackURL,
      });
      expect(requested.status).toBe(200);
      const mail = inbox.at(-1);
      expect(mail).toBeDefined();
      expect(mail!.to).toBe(email);
      const link = mail!.text?.match(/https:\/\/\S+/)?.[0];
      expect(link).toBeTruthy();
      expect(link!.startsWith(ORIGIN + "/api/auth/magic-link/verify?token=")).toBeTrue();
      return send(link!.slice(ORIGIN.length));
    }

    return { send, json, signIn };
  }

  return { browser, inbox, env, sqlite };
}

describe("contextual Follow / Watch with Better Auth and D1", () => {
  test("anonymous readers stay unblocked and can sign in via one-tap email link to manage isolated watches", async () => {
    const site = createTestSite();
    const ana = site.browser("a");

    // Anonymous reading and watch-status check work cleanly without auth errors.
    const guest = await ana.json<{ signedIn: boolean; signIn: { on: boolean; email: boolean }; watches: unknown[] }>("/api/watches");
    expect(guest.signedIn).toBe(false);
    expect(guest.signIn).toEqual({ on: true, email: true });
    expect(guest.watches).toEqual([]);

    // Unauthenticated mutations are rejected.
    expect(
      (await ana.send("/api/watches", "POST", { targetType: "place", targetId: "loudoun", label: "Loudoun County, VA" })).status,
    ).toBe(401);

    // Cross-origin mutations are rejected before touching auth state.
    expect(
      (await ana.send("/api/watches", "POST", { targetType: "place", targetId: "loudoun" }, "https://evil.example")).status,
    ).toBe(403);

    // Sign in with a one-tap magic link sent from cloudpost@forms.mistystep.io.
    const verifyRes = await ana.signIn("ana@example.com");
    expect(verifyRes.status).toBe(302);
    expect(verifyRes.headers.get("location")).toBe(ORIGIN + "/?follow=saved");
    expect(site.inbox[0].from).toEqual({ email: "cloudpost@forms.mistystep.io", name: "Cloudpost" });

    // Magic links work once; replaying the link fails.
    const linkPath = site.inbox[0].text!.match(/https:\/\/\S+/)![0].slice(ORIGIN.length);
    const replay = await site.browser("x").send(linkPath);
    expect(replay.headers.get("location") ?? "").toContain("error=");

    // Save a county watch and a commitment watch.
    const savedCounty = await ana.json<{ ok: boolean; watches: Array<{ id: string; targetType: string; targetId: string }> }>(
      "/api/watches",
      "POST",
      {
        targetType: "place",
        targetId: "loudoun",
        label: "Loudoun County, VA",
      },
    );
    expect(savedCounty.ok).toBe(true);
    expect(savedCounty.watches).toHaveLength(1);

    const savedDeal = await ana.json<{ ok: boolean; watches: Array<{ id: string; targetType: string; targetId: string }> }>(
      "/api/watches",
      "POST",
      {
        targetType: "deal",
        targetId: "meta-investment-sc-aiken",
        label: "Meta · Investment (Aiken County, SC)",
        placeId: "45003",
        fingerprint: "deal:open:1:2026-12-19",
      },
    );
    expect(savedDeal.ok).toBe(true);
    expect(savedDeal.watches).toHaveLength(2);

    // Update digest preference.
    const prefRes = await ana.json<{ ok: boolean; preferences: { digestCadence: string } }>(
      "/api/watches/preferences",
      "PUT",
      { digestCadence: "weekly" },
    );
    expect(prefRes.ok).toBe(true);
    expect(prefRes.preferences.digestCadence).toBe("weekly");

    // Second user sees none of Ana's watches and cannot delete them.
    const ben = site.browser("b");
    await ben.signIn("ben@example.com");
    const benState = await ben.json<{ signedIn: boolean; watches: unknown[] }>("/api/watches");
    expect(benState.signedIn).toBe(true);
    expect(benState.watches).toEqual([]);

    const anaWatchId = savedDeal.watches[0].id;
    await ben.send(`/api/watches?watchId=${encodeURIComponent(anaWatchId)}`, "DELETE");
    const anaAfter = await ana.json<{ watches: unknown[] }>("/api/watches");
    expect(anaAfter.watches).toHaveLength(2);

    // Ana can remove her own watch and sign out cleanly.
    const removed = await ana.json<{ ok: boolean; watches: unknown[] }>(
      `/api/watches?watchId=${encodeURIComponent(anaWatchId)}`,
      "DELETE",
    );
    expect(removed.ok).toBe(true);
    expect(removed.watches).toHaveLength(1);

    expect((await ana.send("/api/watches/sign-out", "POST")).status).toBe(200);
    const afterSignOut = await ana.json<{ signedIn: boolean; user: null }>("/api/watches");
    expect(afterSignOut.signedIn).toBe(false);
    expect(afterSignOut.user).toBeNull();
  });

  test("magic-link requests are rate-limited per IP without affecting other readers", async () => {
    const site = createTestSite();
    const client = site.browser("r");
    const statuses: number[] = [];
    for (let i = 0; i < 5; i++) {
      const res = await client.send("/api/auth/sign-in/magic-link", "POST", {
        email: `reader${i}@example.com`,
      });
      statuses.push(res.status);
    }
    expect(statuses).toEqual([200, 200, 200, 429, 429]);
    expect(site.inbox).toHaveLength(3);

    const other = await site.browser("s").send("/api/auth/sign-in/magic-link", "POST", {
      email: "neighbor@example.com",
    });
    expect(other.status).toBe(200);
  });

  test("change digests send calm emails only when watched evidence materially changes and respect cadence", async () => {
    const site = createTestSite();
    const ana = site.browser("d");
    await ana.signIn("ana@example.com");
    await ana.send("/api/watches", "POST", {
      targetType: "deal",
      targetId: "meta-investment-sc-aiken",
      label: "Meta · Investment (Aiken County, SC)",
      placeId: "45003",
    });

    const initialRecords: EvidenceEntry[] = [
      {
        id: "meta-sc-plan",
        deal: "meta-investment-sc-aiken",
        place: "45003",
        project: "Meta Aiken Data Center",
        topic: "investment",
        kind: "plan",
        stage: "projected",
        medium: "company",
        date: "2026-06",
        title: "Planned investment",
        text: "Meta lists at least $800 million in planned investment.",
        limit: "Actual spending remains unknown.",
        value: 800,
        unit: "million USD",
        source: "Meta",
        url: "https://datacenters.atmeta.com/us-locations/aiken/",
        locator: "Meta US directory",
      },
    ];

    const sentBefore = site.inbox.length;
    // First digest check records the baseline fingerprint quietly without sending a false-positive email.
    const firstPass = await sendDueDigests(site.env, initialRecords, new Date("2026-12-19T12:00:00Z"));
    expect(firstPass.sent).toBe(0);
    expect(site.inbox).toHaveLength(sentBefore);

    // Unchanged evidence sends nothing.
    const unchanged = await sendDueDigests(site.env, initialRecords, new Date("2026-12-20T12:00:00Z"));
    expect(unchanged.sent).toBe(0);

    // When a new interim progress record lands, a digest is delivered.
    const updatedRecords: EvidenceEntry[] = [
      ...initialRecords,
      {
        ...initialRecords[0],
        id: "meta-sc-progress",
        kind: "reported",
        stage: "progress",
        date: "2026-12",
        text: "County filing reports initial phase construction underway.",
      },
    ];
    const changed = await sendDueDigests(site.env, updatedRecords, new Date("2026-12-21T12:00:00Z"));
    expect(changed.sent).toBe(1);
    expect(site.inbox).toHaveLength(sentBefore + 1);
    const digestMail = site.inbox.at(-1)!;
    expect(digestMail.to).toBe("ana@example.com");
    expect(digestMail.subject).toContain("Meta · Investment");
    expect(digestMail.text).toContain("Interim report filed");

    // Within the monthly cadence window, another change does not spam the inbox.
    const tooSoon = await sendDueDigests(
      site.env,
      [...updatedRecords, { ...initialRecords[0], id: "meta-sc-progress-2", kind: "reported", stage: "progress", date: "2026-12-25" }],
      new Date("2026-12-26T12:00:00Z"),
    );
    expect(tooSoon.sent).toBe(0);
  });

  test("passkey-only account can verify and link an email while keeping saved watches intact", async () => {
    const site = createTestSite();
    const reader = site.browser("p");
    await reader.signIn("temp-setup@example.com");

    // Simulate a passkey-only account (synthetic @passkey.invalid email, unverified).
    site.sqlite
      .query('UPDATE "user" SET email = ?, "emailVerified" = 0 WHERE email = ?')
      .run("pk-device-1@passkey.invalid", "temp-setup@example.com");

    const beforeSave = await reader.send("/api/watches", "POST", {
      targetType: "place",
      targetId: "loudoun",
      label: "Loudoun County, VA",
    });
    expect(beforeSave.status).toBe(200);

    // Unverified passkey account cannot turn on digests directly yet.
    const blockedPref = await reader.send("/api/watches/preferences", "PUT", {
      digestCadence: "weekly",
    });
    expect(blockedPref.status).toBe(400);

    // Request verification link to attach a real email.
    const reqLink = await reader.send("/api/watches/email", "POST", {
      email: "resident@example.org",
    });
    expect(reqLink.status).toBe(200);
    const mail = site.inbox.at(-1);
    expect(mail?.to).toBe("resident@example.org");
    const match = mail?.text?.match(/https:\/\/cloudpost\.test\/api\/watches\/verify-email\?token=[^\s]+/);
    expect(match).toBeTruthy();

    // Open single-use link to verify and link email.
    const verifyUrl = new URL(match![0]);
    const verified = await reader.send(verifyUrl.pathname + verifyUrl.search, "GET");
    expect(verified.status).toBe(302);
    expect(verified.headers.get("location")).toBe(ORIGIN + "/?watches=1&email=linked");

    // Replay of the same token fails cleanly.
    const replay = await reader.send(verifyUrl.pathname + verifyUrl.search, "GET");
    expect(replay.status).toBe(302);
    expect(replay.headers.get("location")).toBe(ORIGIN + "/?watches=1&email=error");

    // Saved watches remain intact and change digests are unlocked.
    const afterRes = await reader.send("/api/watches");
    const after = (await afterRes.json()) as {
      signedIn: boolean;
      user: { email: string | null; emailVerified: boolean };
      watches: { targetId: string }[];
      preferences: { digestCadence: string };
    };
    expect(after.signedIn).toBe(true);
    expect(after.user.email).toBe("resident@example.org");
    expect(after.user.emailVerified).toBe(true);
    expect(after.watches.map((w) => w.targetId)).toEqual(["loudoun"]);
    expect(after.preferences.digestCadence).toBe("monthly");

    const updatedPref = await reader.send("/api/watches/preferences", "PUT", {
      digestCadence: "weekly",
    });
    expect(updatedPref.status).toBe(200);
  });

  test("without BETTER_AUTH_SECRET, sign-in reports off gracefully and public endpoints remain healthy", async () => {
    const { db } = createMigratedD1();
    const env: Env = { DB: db };
    const authRes = await handleRequest(new Request(ORIGIN + "/api/auth/get-session"), env);
    expect(authRes.status).toBe(503);

    const watchRes = await handleRequest(new Request(ORIGIN + "/api/watches"), env);
    expect(watchRes.status).toBe(200);
    const body = (await watchRes.json()) as { signedIn: boolean; signIn: { on: boolean; email: boolean } };
    expect(body.signedIn).toBe(false);
    expect(body.signIn).toEqual({ on: false, email: false });

    expect(displayEmail("abc@passkey.invalid")).toBeNull();
    expect(displayEmail("resident@example.org")).toBe("resident@example.org");
  });
});
