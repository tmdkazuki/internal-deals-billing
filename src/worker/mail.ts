// メール送信（Resend API）と Slack 通知。キー未設定なら送らずにログだけ出す
import type { Env } from "./env";

export interface Mail {
  to: string | string[];
  subject: string;
  text: string;
  html?: string;
  cc?: string[];
  attachments?: { filename: string; content: string }[]; // content は base64
  /** 用途：送信元・返信先を切り替える（既定は通知） */
  purpose?: MailPurpose;
}

/** 用途。notice＝共通（各用途が空欄のときに使う既定値） */
export type MailPurpose = "notice" | "invite" | "reset" | "alert" | "invoice" | "contract";
export const MAIL_PURPOSE_LABEL: Record<MailPurpose, string> = {
  notice: "共通", invite: "招待", reset: "パスワード再設定", alert: "期限アラート", invoice: "請求書", contract: "契約書類",
};

async function setting(env: Env, key: string): Promise<string> {
  try {
    const r = await env.DB.prepare("SELECT value FROM settings WHERE key = ?").bind(key).first<{ value: string }>();
    return (r?.value ?? "").trim();
  } catch { return ""; }
}

/** 送信元：用途ごとの設定 → 共通の設定（mail_from） → wrangler.toml の MAIL_FROM */
export async function mailFrom(env: Env, purpose: MailPurpose = "notice"): Promise<string> {
  if (purpose !== "notice") { const v = await setting(env, `mail_from_${purpose}`); if (v) return v; }
  return (await setting(env, "mail_from")) || (env.MAIL_FROM || "").trim();
}

/** 返信先：用途ごとの設定 → 共通の返信先（どちらも空なら付けない） */
export async function mailReplyTo(env: Env, purpose: MailPurpose = "notice"): Promise<string> {
  return (await setting(env, `mail_reply_${purpose}`)) || (purpose !== "notice" ? await setting(env, "mail_reply_notice") : "");
}

export async function mailEnabled(env: Env): Promise<boolean> {
  return !!env.RESEND_API_KEY && !!(await mailFrom(env));
}

export async function sendMailDetailed(env: Env, m: Mail): Promise<{ ok: boolean; error?: string }> {
  const purpose = m.purpose ?? "notice";
  const from = await mailFrom(env, purpose);
  const replyTo = await mailReplyTo(env, purpose);
  if (!env.RESEND_API_KEY) return { ok: false, error: "RESEND_API_KEY が未設定です" };
  if (!from) return { ok: false, error: `送信元アドレスが未設定です（「設定 → メール送信」の「共通（既定）」か「${MAIL_PURPOSE_LABEL[purpose]}」に入力して保存してください）` };
  try {
    const res = await fetch(env.RESEND_API_URL || "https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from, to: Array.isArray(m.to) ? m.to : [m.to], cc: m.cc, subject: m.subject, text: m.text, html: m.html, attachments: m.attachments,
        reply_to: replyTo ? replyTo.split(/[,\s]+/).filter(Boolean) : undefined,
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
