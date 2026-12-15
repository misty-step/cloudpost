import { feedbackOptions, feedbackPage, messageLimit } from "../shared/feedback.ts";
import type { Env } from "./env.ts";
import { notifyFeedback, singleMailbox } from "./feedback-mail.ts";

const reply = (status:number) => new Response(null, {status, headers:{"Cache-Control":"no-store"}});
const maxBytes = 32768;

export async function submitFeedback(request:Request, env:Env, waitUntil?: (task: Promise<void>) => void) {
  if (request.method !== "POST") return reply(405);
  if (request.headers.get("Origin") !== new URL(request.url).origin) return reply(403);
  if (request.headers.get("Content-Type")?.split(";")[0].trim() !== "application/json") return reply(415);
  if (!env.DB || !env.FEEDBACK_LIMIT) return reply(503);
  if (!request.body) return reply(400);
  if (Number(request.headers.get("Content-Length")) > maxBytes) return reply(413);

  try {
    const key = request.headers.get("CF-Connecting-IP") ?? "local";
    if (!(await env.FEEDBACK_LIMIT.limit({key})).success) return reply(429);
  } catch { return reply(503); }

  let data;
  try {
    const reader = request.body.getReader();
    const decoder = new TextDecoder("utf-8",{fatal:true});
    let size=0, body="";
    while (true) {
      const {done,value} = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        return reply(413);
      }
      body += decoder.decode(value,{stream:true});
    }
    data=JSON.parse(body+decoder.decode());
  } catch { return reply(400); }

  const {id,category,message,email,page} = data ?? {};
  if (typeof id !== "string" || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(id)
    || !feedbackOptions.some(o=>o.id===category)
    || typeof message !== "string" || !message.trim() || message.length>messageLimit || /\p{Cc}/u.test(message.replace(/[\n\r\t]/g,""))
    || (email!=null && !singleMailbox(email))
    || (page!=null && (typeof page!=="string" || !page.startsWith("/") || feedbackPage(page.slice(2))!==page))) return reply(400);

  try {
    // The client reuses its random receipt for retries after a lost response.
    const result=await env.DB.prepare(
      "INSERT INTO feedback (id,category,message,email,page) VALUES (?,?,?,?,?) ON CONFLICT(id) DO NOTHING"
    ).bind(id,category,message.trim(),email??null,page??null).run();
    if (!result.success) return reply(503);
    if (result.meta.changes) {
      const delivery = notifyFeedback(env, id);
      if (waitUntil) waitUntil(delivery);
      else await delivery;
    }
    return reply(204);
  } catch { return reply(503); }
}
