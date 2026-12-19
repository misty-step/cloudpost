import type { D1Database } from "@cloudflare/workers-types";
import { localArea, placeName } from "../shared/query.ts";
import { studyIndex, statusOf } from "../shared/register.ts";
import type { EvidenceEntry } from "../shared/types.ts";
import {
  DIGEST_CADENCE_DAYS,
  isDigestCadence,
  isWatchTargetType,
  watchUrl,
  type DigestCadence,
  type WatchAccountState,
  type WatchItem,
  type WatchPreferences,
  type WatchTargetType,
} from "../shared/watches.ts";
import { authFor, displayEmail, signInStatus } from "./auth.ts";
import type { Env } from "./env.ts";
import { loadBook } from "./records.ts";

const MAX_WATCHES_PER_USER = 100;
const MAX_BODY_BYTES = 8192;
const DEAL_TOKEN_RE = /^[a-z0-9][a-z0-9.:_-]{0,249}$/i;
const DEFAULT_EMAIL_FROM = "cloudpost@forms.mistystep.io";

interface WatchRow {
  id: string;
  target_type: WatchTargetType;
  target_id: string;
  label: string;
  place_id: string | null;
  last_fingerprint: string | null;
  created_at: string;
}

interface PreferenceRow {
  digest_cadence: DigestCadence;
  last_digest_at: string | null;
}

function noStoreJson(data: unknown, status = 200, extraHeaders?: Headers): Response {
  const headers = new Headers(extraHeaders);
  headers.set("Content-Type", "application/json; charset=utf-8");
  headers.set("Cache-Control", "no-store");
  return new Response(JSON.stringify(data), { status, headers });
}

function sameOrigin(request: Request, env: Env): boolean {
  const reqOrigin = request.headers.get("Origin");
  if (!reqOrigin) return false;
  const arrives = new URL(request.url).origin;
  return reqOrigin === arrives || Boolean(env.ORIGIN && reqOrigin === env.ORIGIN);
}

async function readJsonBody(request: Request): Promise<Record<string, unknown> | null> {
  if (!request.body) return null;
  const contentType = request.headers.get("Content-Type")?.split(";")[0].trim();
  if (contentType && contentType !== "application/json") return null;
  const reader = request.body.getReader();
  const buffer = new Uint8Array(MAX_BODY_BYTES);
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      if (!length) return {};
      try {
        const parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(buffer.subarray(0, length)));
        return parsed && typeof parsed === "object" && !Array.isArray(parsed)
          ? (parsed as Record<string, unknown>)
          : null;
      } catch {
        return null;
      }
    }
    if (length + value.byteLength > buffer.byteLength) {
      await reader.cancel();
      return null;
    }
    buffer.set(value, length);
    length += value.byteLength;
  }
}

function toWatchItem(row: WatchRow): WatchItem {
  return {
    id: row.id,
    targetType: row.target_type,
    targetId: row.target_id,
    label: row.label,
    placeId: row.place_id,
    lastFingerprint: row.last_fingerprint,
    createdAt: row.created_at,
  };
}

async function listWatches(db: D1Database, userId: string): Promise<WatchItem[]> {
  const { results } = await db
    .prepare(
      `SELECT id, target_type, target_id, label, place_id, last_fingerprint, created_at
       FROM watches
       WHERE user_id = ?
       ORDER BY created_at DESC
       LIMIT ?`,
    )
    .bind(userId, MAX_WATCHES_PER_USER)
    .all<WatchRow>();
  return results.map(toWatchItem);
}

async function readPreferences(
  db: D1Database,
  userId: string,
  hasVerifiedEmail: boolean,
): Promise<WatchPreferences> {
  const row = await db
    .prepare("SELECT digest_cadence, last_digest_at FROM watch_preferences WHERE user_id = ?")
    .bind(userId)
    .first<PreferenceRow>();
  if (row) {
    return {
      digestCadence: hasVerifiedEmail ? row.digest_cadence : "off",
      lastDigestAt: row.last_digest_at,
    };
  }
  return {
    digestCadence: hasVerifiedEmail ? "monthly" : "off",
    lastDigestAt: null,
  };
}

function cleanLabel(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.replace(/\s+/g, " ").trim();
  if (!trimmed || trimmed.length > 160 || /\p{Cc}/u.test(trimmed)) return null;
  return trimmed;
}

function cleanFingerprint(value: unknown): string | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 128 || /\p{Cc}/u.test(trimmed)) return null;
  return trimmed;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/** Deterministic summary fingerprint of current evidence for a watched place or deal. */
export function evidenceFingerprint(
  records: EvidenceEntry[],
  targetType: WatchTargetType,
  targetId: string,
): { fingerprint: string; summary: string } | null {
  if (targetType === "deal") {
    const studies = studyIndex(records, "US");
    const study = studies.find((s) => s.id === targetId);
    if (!study) {
      const matching = records.filter((r) => r.deal === targetId || r.id === targetId);
      if (!matching.length) return null;
      const latest = matching.map((r) => r.date).sort().at(-1) ?? "";
      return {
        fingerprint: `records:${matching.length}:${latest}`,
        summary: `${matching.length} source ${matching.length === 1 ? "record" : "records"} (latest ${latest})`,
      };
    }
    const status = statusOf(study);
    const latest = study.rows.map((r) => r.date).sort().at(-1) ?? "";
    const statusLabel: Record<string, string> = {
      met: "Target met",
      missed: "Target missed",
      progress: "Interim report filed",
      open: "Outcome open",
      historical: "Past proposal",
    };
    return {
      fingerprint: `deal:${status}:${study.rows.length}:${latest}`,
      summary: `${statusLabel[status] ?? status} · ${study.rows.length} ${study.rows.length === 1 ? "record" : "records"} (latest ${latest})`,
    };
  }

  const matching = records.filter(
    (r) =>
      targetId === "US" ||
      r.place === targetId ||
      localArea(r.place)?.state === targetId ||
      r.places?.includes(targetId),
  );
  if (!matching.length) return { fingerprint: "place:0:", summary: "No records filed yet" };
  const latest = matching.map((r) => r.date).sort().at(-1) ?? "";
  return {
    fingerprint: `place:${matching.length}:${latest}`,
    summary: `${matching.length} ${matching.length === 1 ? "record" : "records"} tracked (latest ${latest})`,
  };
}

export async function handleWatches(request: Request, env: Env, subPath: string): Promise<Response> {
  const status = signInStatus(env);
  const { method } = request;

  if (subPath === "/sign-out" && method === "POST") {
    if (!sameOrigin(request, env)) return noStoreJson({ error: "forbidden" }, 403);
    if (!status.on) return noStoreJson({ ok: true });
    const better = authFor(request, env);
    const out = await better.api.signOut({
      headers: request.headers,
      asResponse: true,
    });
    const headers = new Headers();
    const setCookies = (out.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie?.() ?? [];
    for (const cookie of setCookies) headers.append("set-cookie", cookie);
    if (!setCookies.length) {
      const single = out.headers.get("set-cookie");
      if (single) headers.append("set-cookie", single);
    }
    return noStoreJson({ ok: true }, 200, headers);
  }

  const better = status.on ? authFor(request, env) : null;
  const session = better ? await better.api.getSession({ headers: request.headers }) : null;
  const user = session?.user ?? null;

  if (subPath === "" && method === "GET") {
    if (!user || !env.DB) {
      const guest: WatchAccountState = {
        signedIn: false,
        user: null,
        signIn: status,
        watches: [],
        preferences: null,
      };
      return noStoreJson(guest);
    }
    const email = displayEmail(user.email);
    const emailVerified = Boolean(email && user.emailVerified);
    const [watches, preferences, passkeyRow] = await Promise.all([
      listWatches(env.DB, user.id),
      readPreferences(env.DB, user.id, emailVerified),
      env.DB.prepare('SELECT COUNT(*) AS n FROM "passkey" WHERE "userId" = ?')
        .bind(user.id)
        .first<{ n: number }>(),
    ]);
    const state: WatchAccountState = {
      signedIn: true,
      user: {
        email,
        emailVerified,
        since: new Date(user.createdAt).getTime(),
        passkeys: Number(passkeyRow?.n ?? 0),
      },
      signIn: status,
      watches,
      preferences,
    };
    return noStoreJson(state);
  }

  if (method !== "POST" && method !== "PUT" && method !== "DELETE") {
    return noStoreJson({ error: "method_not_allowed" }, 405);
  }
  if (!sameOrigin(request, env)) {
    return noStoreJson({ error: "forbidden" }, 403);
  }
  if (!user || !env.DB) {
    return noStoreJson({ error: "sign_in_required", message: "Sign in to save watches." }, 401);
  }

  const email = displayEmail(user.email);
  const emailVerified = Boolean(email && user.emailVerified);

  if (subPath === "" && method === "POST") {
    const body = await readJsonBody(request);
    if (!body) return noStoreJson({ error: "invalid_body" }, 400);

    const targetType = body.targetType;
    const rawTargetId = typeof body.targetId === "string" ? body.targetId.trim() : "";
    if (!isWatchTargetType(targetType) || !rawTargetId) {
      return noStoreJson({ error: "invalid_target" }, 400);
    }
    if (targetType === "place" && !placeName(rawTargetId)) {
      return noStoreJson({ error: "unknown_place" }, 400);
    }
    if (targetType === "deal" && !DEAL_TOKEN_RE.test(rawTargetId)) {
      return noStoreJson({ error: "invalid_deal" }, 400);
    }

    const label =
      cleanLabel(body.label) ?? (targetType === "place" ? placeName(rawTargetId) : null);
    if (!label) return noStoreJson({ error: "invalid_label" }, 400);

    let placeId: string | null = null;
    if (targetType === "place") {
      placeId = rawTargetId;
    } else if (typeof body.placeId === "string" && body.placeId.trim()) {
      const candidate = body.placeId.trim();
      if (!placeName(candidate)) return noStoreJson({ error: "invalid_place" }, 400);
      placeId = candidate;
    }
    const fingerprint = cleanFingerprint(body.fingerprint);

    const existing = await env.DB.prepare(
      "SELECT id FROM watches WHERE user_id = ? AND target_type = ? AND target_id = ?",
    )
      .bind(user.id, targetType, rawTargetId)
      .first<{ id: string }>();

    if (!existing) {
      const countRow = await env.DB.prepare("SELECT COUNT(*) AS n FROM watches WHERE user_id = ?")
        .bind(user.id)
        .first<{ n: number }>();
      if (Number(countRow?.n ?? 0) >= MAX_WATCHES_PER_USER) {
        return noStoreJson(
          { error: "watch_limit", message: `You can follow up to ${MAX_WATCHES_PER_USER} items.` },
          409,
        );
      }
    }

    const watchId = existing?.id ?? crypto.randomUUID();
    await env.DB.prepare(
      `INSERT OR IGNORE INTO watch_preferences (user_id, digest_cadence)
       VALUES (?, ?)`,
    )
      .bind(user.id, emailVerified ? "monthly" : "off")
      .run();

    await env.DB.prepare(
      `INSERT INTO watches (id, user_id, target_type, target_id, label, place_id, last_fingerprint)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (user_id, target_type, target_id) DO UPDATE SET
         label = excluded.label,
         place_id = COALESCE(excluded.place_id, watches.place_id),
         last_fingerprint = COALESCE(excluded.last_fingerprint, watches.last_fingerprint)`,
    )
      .bind(watchId, user.id, targetType, rawTargetId, label, placeId, fingerprint)
      .run();

    const [watches, preferences] = await Promise.all([
      listWatches(env.DB, user.id),
      readPreferences(env.DB, user.id, emailVerified),
    ]);
    const watch = watches.find((w) => w.targetType === targetType && w.targetId === rawTargetId) ?? null;
    return noStoreJson({ ok: true, watch, watches, preferences });
  }

  if (subPath === "" && method === "DELETE") {
    const url = new URL(request.url);
    const watchId = url.searchParams.get("watchId")?.trim();
    const targetType = url.searchParams.get("type")?.trim();
    const targetId = url.searchParams.get("id")?.trim();

    if (watchId) {
      await env.DB.prepare("DELETE FROM watches WHERE user_id = ? AND id = ?")
        .bind(user.id, watchId)
        .run();
    } else if (isWatchTargetType(targetType) && targetId) {
      await env.DB.prepare(
        "DELETE FROM watches WHERE user_id = ? AND target_type = ? AND target_id = ?",
      )
        .bind(user.id, targetType, targetId)
        .run();
    } else {
      return noStoreJson({ error: "missing_watch_selector" }, 400);
    }

    const watches = await listWatches(env.DB, user.id);
    return noStoreJson({ ok: true, watches });
  }

  if (subPath === "/preferences" && method === "PUT") {
    const body = await readJsonBody(request);
    if (!body || !isDigestCadence(body.digestCadence)) {
      return noStoreJson({ error: "invalid_cadence" }, 400);
    }
    if (body.digestCadence !== "off" && !emailVerified) {
      return noStoreJson(
        {
          error: "email_required",
          message: "Sign in with an email link to receive emailed change digests.",
        },
        400,
      );
    }
    await env.DB.prepare(
      `INSERT INTO watch_preferences (user_id, digest_cadence, updated_at)
       VALUES (?, ?, CURRENT_TIMESTAMP)
       ON CONFLICT (user_id) DO UPDATE SET
         digest_cadence = excluded.digest_cadence,
         updated_at = CURRENT_TIMESTAMP`,
    )
      .bind(user.id, body.digestCadence)
      .run();

    const preferences = await readPreferences(env.DB, user.id, emailVerified);
    return noStoreJson({ ok: true, preferences });
  }

  return noStoreJson({ error: "not_found" }, 404);
}

interface DueDigestUser {
  user_id: string;
  email: string;
  digest_cadence: Exclude<DigestCadence, "off">;
  last_digest_at: string | null;
}

/** Periodically check watched counties and commitments and email calm change digests. */
export async function sendDueDigests(
  env: Env,
  recordsOverride?: EvidenceEntry[],
  now = new Date(),
): Promise<{ checked: number; sent: number }> {
  const sender = env.EMAIL ?? env.FEEDBACK_MAIL;
  if (!env.DB || !sender) return { checked: 0, sent: 0 };

  const { results: candidates } = await env.DB.prepare(
    `SELECT p.user_id, u.email, p.digest_cadence, p.last_digest_at
     FROM watch_preferences p
     JOIN "user" u ON u.id = p.user_id
     WHERE p.digest_cadence != 'off'
       AND u."emailVerified" = 1
       AND u.email NOT LIKE '%@passkey.invalid'
       AND EXISTS (SELECT 1 FROM watches w WHERE w.user_id = p.user_id)
     LIMIT 20`,
  ).all<DueDigestUser>();

  if (!candidates.length) return { checked: 0, sent: 0 };

  const records = recordsOverride ?? (await loadBook())?.records ?? [];
  if (!records.length) return { checked: 0, sent: 0 };

  const baseUrl = env.ORIGIN || "https://cloudpost.mistystep.io";
  const from = env.EMAIL_FROM || DEFAULT_EMAIL_FROM;
  let checked = 0;
  let sent = 0;

  for (const user of candidates) {
    const intervalMs = DIGEST_CADENCE_DAYS[user.digest_cadence] * 86_400_000;
    if (user.last_digest_at) {
      const elapsed = now.getTime() - Date.parse(user.last_digest_at);
      if (Number.isFinite(elapsed) && elapsed < intervalMs) continue;
    }
    checked++;

    const watches = await listWatches(env.DB, user.user_id);
    const changes: { watch: WatchItem; summary: string; fingerprint: string }[] = [];
    const baselineUpdates: { id: string; fingerprint: string }[] = [];

    for (const watch of watches) {
      const current = evidenceFingerprint(records, watch.targetType, watch.targetId);
      if (!current) continue;
      if (!watch.lastFingerprint) {
        // Initialize baseline quietly without sending a false-positive alert.
        baselineUpdates.push({ id: watch.id, fingerprint: current.fingerprint });
      } else if (watch.lastFingerprint !== current.fingerprint) {
        changes.push({ watch, summary: current.summary, fingerprint: current.fingerprint });
      }
    }

    for (const update of baselineUpdates) {
      await env.DB.prepare("UPDATE watches SET last_fingerprint = ? WHERE id = ?")
        .bind(update.fingerprint, update.id)
        .run();
    }

    if (!changes.length) continue;

    const lines = changes.map(({ watch, summary }) => {
      const link = baseUrl + watchUrl(watch);
      return `• ${watch.label}\n  ${summary}\n  ${link}`;
    });
    const htmlItems = changes.map(({ watch, summary }) => {
      const link = escapeHtml(baseUrl + watchUrl(watch));
      return `<li><strong><a href="${link}">${escapeHtml(watch.label)}</a></strong> — ${escapeHtml(summary)}</li>`;
    });
    const manageLink = baseUrl + "/?watches=1";
    const subject =
      changes.length === 1
        ? `Cloudpost update: ${changes[0].watch.label}`
        : `Cloudpost digest: ${changes.length} watched items updated`;

    try {
      await sender.send({
        from: { email: from, name: "Cloudpost" },
        to: user.email,
        subject,
        text: [
          "New evidence or status updates landed for places and commitments you follow on Cloudpost:",
          "",
          ...lines,
          "",
          `Manage your watches or change digest cadence: ${manageLink}`,
        ].join("\n"),
        html: [
          "<p>New evidence or status updates landed for places and commitments you follow on Cloudpost:</p>",
          `<ul>${htmlItems.join("")}</ul>`,
          `<p><a href="${escapeHtml(manageLink)}">Manage your watches or turn off digests</a></p>`,
        ].join(""),
      });

      const sentAt = now.toISOString();
      for (const change of changes) {
        await env.DB.prepare("UPDATE watches SET last_fingerprint = ? WHERE id = ?")
          .bind(change.fingerprint, change.watch.id)
          .run();
      }
      await env.DB.prepare("UPDATE watch_preferences SET last_digest_at = ? WHERE user_id = ?")
        .bind(sentAt, user.user_id)
        .run();
      await env.DB.prepare(
        "INSERT INTO digest_deliveries (id, user_id, sent_at, summary) VALUES (?, ?, ?, ?)",
      )
        .bind(
          crypto.randomUUID(),
          user.user_id,
          sentAt,
          changes.map((c) => `${c.watch.label}: ${c.summary}`).join("; ").slice(0, 1000),
        )
        .run();
      sent++;
    } catch {
      console.error("Cloudpost watch digest delivery failed", user.user_id);
    }
  }

  return { checked, sent };
}
