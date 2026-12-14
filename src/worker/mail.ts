// メール送信（Resend API）と Slack 通知。キー未設定なら送らずにログだけ出す
import type { Env } from "./env";

export interface Mail {
  to: string | string[];
  subject: string;
  text: string;
  html?: string;
  cc?: string[];
  attachments?: { filename: string; content: string }[]; // content は base64
}

/** 送信元：設定画面の値 → wrangler.toml の MAIL_FROM */
async function mailFrom(env: Env): Promise<string> {
  try {
    const r = await env.DB.prepare("SELECT value FROM settings WHERE key = 'mail_from'").first<{ value: string }>();
    if (r?.value?.trim()) return r.value.trim();
  } catch {}
  return (env.MAIL_FROM || "").trim();
}

export async function mailEnabled(env: Env): Promise<boolean> {
  return !!env.RESEND_API_KEY && !!(await mailFrom(env));
}

export async function sendMailDetailed(env: Env, m: Mail): Promise<{ ok: boolean; error?: string }> {
  const from = await mailFrom(env);
  if (!env.RESEND_API_KEY) return { ok: false, error: "RESEND_API_KEY が未設定です" };
  if (!from) return { ok: false, error: "送信元アドレスが未設定です（設定画面の「送信元メールアドレス」）" };
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from, to: Array.isArray(m.to) ? m.to : [m.to], cc: m.cc, subject: m.subject, text: m.text, html: m.html, attachments: m.attachments,
      }),
    });
    if (!res.ok) {
      const body = await res.text();
      console.error("[mail:error]", res.status, body);
      let msg = body;
      try { msg = JSON.parse(body).message ?? body; } catch {}
      return { ok: false, error: `Resend ${res.status}: ${msg}`.slice(0, 300) };
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, error: String(e) };
  }
}

export async function sendMail(env: Env, m: Mail): Promise<boolean> {
  if (!env.RESEND_API_KEY) {
    console.log("[mail:skip]", JSON.stringify({ to: m.to, subject: m.subject }));
    return false;
  }
  return (await sendMailDetailed(env, m)).ok;
}

export async function sendSlack(env: Env, text: string): Promise<boolean> {
  if (!env.SLACK_WEBHOOK_URL) return false;
  const res = await fetch(env.SLACK_WEBHOOK_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text }),
  });
  return res.ok;
}
