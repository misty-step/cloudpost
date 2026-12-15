import { feedbackOptions, type FeedbackKind } from "../shared/feedback.ts";
import { isSafeHttpUrl } from "../shared/validate.ts";
import type { Env } from "./env.ts";

interface Feedback {
  category: FeedbackKind;
  message: string;
  email: string | null;
  page: string | null;
}

// Only one bare mailbox may enter Reply-To. No names, lists or headers.
export function singleMailbox(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 254) return false;
  const [local, domain, extra] = value.split("@");
  return extra === undefined && !!domain && local.length <= 64
    && local.split(".").every(part => /^[a-zA-Z0-9!#$%&'*+/=?^_`{|}~-]+$/.test(part))
    && domain.includes(".") && domain.split(".").every(label =>
      /^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$/.test(label));
}

export async function notifyFeedback(env: Env, id: string) {
  const {DB, FEEDBACK_MAIL, FEEDBACK_TO} = env;
  if (!DB || !FEEDBACK_MAIL || !FEEDBACK_TO) return;

  try {
    // Claim atomically against concurrent submissions and cron runs. A failed
    // send or interrupted Worker leaves the message eligible for a retry.
    const row = await DB.prepare(
      `UPDATE feedback SET notify_after = unixepoch() + 300
       WHERE id = ? AND notify_after <= unixepoch()
       RETURNING category, message, email, page`
    ).bind(id).first<Feedback>();
    if (!row) return;

    const label = feedbackOptions.find(option => option.id === row.category)!.label;
    const link = row.page && "https://cloudpost.mistystep.io" + row.page;
    const replyTo = singleMailbox(row.email) ? row.email : undefined;
    const text = [
      replyTo ? "Reply to reach " + replyTo : "Anonymous submission · No reply address provided.",
      ...(link && isSafeHttpUrl(link) ? ["Page: " + link] : []),
      "",
      row.message,
    ].join("\n");

    await FEEDBACK_MAIL.send({
      from: {name: "Cloudpost", email: "cloudpost@forms.mistystep.io"},
      to: FEEDBACK_TO,
      ...(replyTo && {replyTo}),
      subject: `[Cloudpost] ${label} · ${id.slice(0, 8)}`,
      text,
    });
    await DB.prepare("UPDATE feedback SET notified_at = CURRENT_TIMESTAMP, notify_after = NULL WHERE id = ?")
      .bind(id).run();
  } catch {
    // Provider errors can include private reader data.
    console.error("Cloudpost feedback email pending retry", id);
  }
}

export async function retryFeedbackMail(env: Env) {
  if (!env.DB || !env.FEEDBACK_MAIL || !env.FEEDBACK_TO) return;
  const pending = await env.DB.prepare(
    "SELECT id FROM feedback WHERE notify_after <= unixepoch() ORDER BY notify_after LIMIT 12"
  ).all<{id:string}>();
  for (const {id} of pending.results) await notifyFeedback(env, id);
}
