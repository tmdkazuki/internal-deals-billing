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

export async function sendMail(env: Env, m: Mail): Promise<boolean> {
  if (!env.RESEND_API_KEY || !env.MAIL_FROM) {
    console.log("[mail:skip]", JSON.stringify({ to: m.to, subject: m.subject }));
    return false;
  }
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: env.MAIL_FROM,
      to: Array.isArray(m.to) ? m.to : [m.to],
      cc: m.cc,
      subject: m.subject,
      text: m.text,
      html: m.html,
      attachments: m.attachments,
    }),
  });
  if (!res.ok) {
    console.error("[mail:error]", res.status, await res.text());
    return false;
  }
  return true;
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

export const mailEnabled = (env: Env) => !!(env.RESEND_API_KEY && env.MAIL_FROM);
