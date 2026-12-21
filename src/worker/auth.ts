// 本人認証：メールアドレス＋パスワード → 2段階認証（TOTP 認証アプリ）
import { Hono, type MiddlewareHandler } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { atLeast, type Role } from "../shared/calc";
import {
  hashPassword, newTotpSecret, otpauthUrl, passwordProblem, randomToken, sha256, verifyPassword, verifyTotp,
} from "./crypto";
import { audit, first, insert, run } from "./db";
import { HttpError, type AppEnv, type Ctx, type SessionUser } from "./env";
import { mailEnabled, sendMail } from "./mail";

const COOKIE = "sid";
const SESSION_HOURS = 12;
const MAX_FAILS = 5;
const LOCK_MINUTES = 15;

const iso = (ms: number) => new Date(ms).toISOString().replace("T", " ").slice(0, 19);

async function createSession(c: Ctx, userId: number, mfaPassed: boolean) {
  const token = randomToken();
  await run(
    c.env.DB,
    "INSERT INTO sessions (id, user_id, mfa_passed, expires_at, ip, user_agent) VALUES (?,?,?,?,?,?)",
    await sha256(token), userId, mfaPassed ? 1 : 0, iso(Date.now() + SESSION_HOURS * 3600_000),
    c.req.header("cf-connecting-ip") ?? null, (c.req.header("user-agent") ?? "").slice(0, 200),
  );
  setCookie(c, COOKIE, token, {
    httpOnly: true, secure: true, sameSite: "Strict", path: "/", maxAge: SESSION_HOURS * 3600,
  });
}

async function loadSession(c: Ctx) {
  const token = getCookie(c, COOKIE);
  if (!token) return null;
  const id = await sha256(token);
  const row = await first<SessionUser & { mfa_passed: number; sid: string }>(
    c.env.DB,
    `SELECT s.id AS sid, s.mfa_passed, u.id, u.email, u.name, u.role, u.totp_enabled
       FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.id = ? AND s.expires_at > datetime('now') AND u.active = 1`,
    id,
  );
  return row;
}

/** ログイン必須（既定で2段階認証も必須） */
export const requireAuth = (needMfa = true): MiddlewareHandler<AppEnv> => async (c, next) => {
  const s = await loadSession(c);
  if (!s) throw new HttpError(401, "ログインしてください");
  if (needMfa && !s.mfa_passed) throw new HttpError(401, "2段階認証が必要です");
  c.set("user", { id: s.id, email: s.email, name: s.name, role: s.role, totp_enabled: s.totp_enabled });
  c.set("sessionId", s.sid);
  c.set("mfaPassed", !!s.mfa_passed);
  await next();
};

export const requireRole = (min: Role): MiddlewareHandler<AppEnv> => async (c, next) => {
  if (!atLeast(c.get("user").role, min)) throw new HttpError(403, "この操作の権限がありません");
  await next();
};

const auth = new Hono<AppEnv>();

auth.get("/state", async (c) => {
  const count = await first<{ n: number }>(c.env.DB, "SELECT COUNT(*) AS n FROM users");
  const s = await loadSession(c);
  return c.json({
    needsSetup: (count?.n ?? 0) === 0,
    appName: c.env.APP_NAME,
    mailEnabled: await mailEnabled(c.env),
    user: s ? { id: s.id, email: s.email, name: s.name, role: s.role, totpEnabled: !!s.totp_enabled } : null,
    mfaPassed: !!s?.mfa_passed,
  });
});

/** 最初の1人（経営メンバー）を作る。ユーザーが1人でもいれば使えない */
auth.post("/setup", async (c) => {
  const { email, name, password } = await c.req.json<{ email: string; name: string; password: string }>();
  const count = await first<{ n: number }>(c.env.DB, "SELECT COUNT(*) AS n FROM users");
  if ((count?.n ?? 0) > 0) throw new HttpError(403, "初期設定は完了しています");
  if (!email || !name) throw new HttpError(400, "メールアドレスと氏名を入力してください");
  const p = passwordProblem(password ?? "");
  if (p) throw new HttpError(400, p);
  const h = await hashPassword(password);
  const id = await insert(c.env.DB, "users", {
    email: email.trim().toLowerCase(), name: name.trim(), role: "executive", password_hash: h.hash, password_salt: h.salt,
  });
  await createSession(c, id, false);
  return c.json({ ok: true });
});

auth.post("/login", async (c) => {
  const { email, password } = await c.req.json<{ email: string; password: string }>();
  const u = await first<any>(c.env.DB, "SELECT * FROM users WHERE email = ? AND active = 1", (email ?? "").trim().toLowerCase());
  const generic = new HttpError(401, "メールアドレスまたはパスワードが違います");
  if (!u || !u.password_hash) throw generic;
  if (u.locked_until && u.locked_until > iso(Date.now())) {
    throw new HttpError(429, `ログインの失敗が続いたため ${LOCK_MINUTES} 分間ロックしています`);
  }
  if (!(await verifyPassword(password ?? "", u.password_hash, u.password_salt))) {
    const fails = u.failed_attempts + 1;
    await run(c.env.DB, "UPDATE users SET failed_attempts = ?, locked_until = ? WHERE id = ?",
      fails >= MAX_FAILS ? 0 : fails, fails >= MAX_FAILS ? iso(Date.now() + LOCK_MINUTES * 60_000) : null, u.id);
    throw generic;
  }
  await run(c.env.DB, "UPDATE users SET failed_attempts = 0, locked_until = NULL WHERE id = ?", u.id);
  await createSession(c, u.id, false);
  return c.json({ ok: true, totpEnabled: !!u.totp_enabled });
});

auth.post("/logout", async (c) => {
  const token = getCookie(c, COOKIE);
  if (token) await run(c.env.DB, "DELETE FROM sessions WHERE id = ?", await sha256(token));
  deleteCookie(c, COOKIE, { path: "/" });
  return c.json({ ok: true });
});

// ---- 2段階認証 ----
auth.post("/totp/setup", requireAuth(false), async (c) => {
  const user = c.get("user");
  if (user.totp_enabled) throw new HttpError(400, "2段階認証は設定済みです");
  const secret = newTotpSecret();
  await run(c.env.DB, "UPDATE users SET totp_secret = ? WHERE id = ?", secret, user.id);
  return c.json({ secret, url: otpauthUrl(secret, user.email, c.env.APP_NAME || "SES管理") });
});

async function checkCode(c: Ctx, code: string) {
  const user = c.get("user");
  const u = await first<any>(c.env.DB, "SELECT totp_secret, totp_last_step, failed_attempts, locked_until FROM users WHERE id = ?", user.id);
  if (!u?.totp_secret) throw new HttpError(400, "認証アプリの登録からやり直してください");
  if (u.locked_until && u.locked_until > iso(Date.now())) throw new HttpError(429, "しばらくしてからお試しください");
  const step = await verifyTotp(u.totp_secret, code ?? "");
  if (step == null || step <= u.totp_last_step) {
    const fails = u.failed_attempts + 1;
    await run(c.env.DB, "UPDATE users SET failed_attempts = ?, locked_until = ? WHERE id = ?",
      fails >= MAX_FAILS ? 0 : fails, fails >= MAX_FAILS ? iso(Date.now() + LOCK_MINUTES * 60_000) : null, user.id);
    throw new HttpError(401, "確認コードが違います（期限切れ・使用済みの可能性もあります）");
  }
  await run(c.env.DB, "UPDATE users SET totp_last_step = ?, failed_attempts = 0 WHERE id = ?", step, user.id);
  await run(c.env.DB, "UPDATE sessions SET mfa_passed = 1 WHERE id = ?", c.get("sessionId"));
}

auth.post("/totp/enable", requireAuth(false), async (c) => {
  const { code } = await c.req.json<{ code: string }>();
  await checkCode(c, code);
  await run(c.env.DB, "UPDATE users SET totp_enabled = 1 WHERE id = ?", c.get("user").id);
  await audit(c, "totp.enable", "users", c.get("user").id);
  return c.json({ ok: true });
});

auth.post("/totp/verify", requireAuth(false), async (c) => {
  if (!c.get("user").totp_enabled) throw new HttpError(400, "先に2段階認証を設定してください");
  const { code } = await c.req.json<{ code: string }>();
  await checkCode(c, code);
  await audit(c, "login", "users", c.get("user").id);
  return c.json({ ok: true });
});

// ---- 招待・パスワード ----
auth.get("/invite/:token", async (c) => {
  const inv = await first<any>(c.env.DB, "SELECT email, name, role FROM invites WHERE token_hash = ? AND used_at IS NULL AND expires_at > datetime('now')", await sha256(c.req.param("token")));
  if (!inv) throw new HttpError(404, "招待リンクが無効か期限切れです");
  return c.json(inv);
});

auth.post("/invite/accept", async (c) => {
  const { token, password } = await c.req.json<{ token: string; password: string }>();
  const th = await sha256(token ?? "");
  const inv = await first<any>(c.env.DB, "SELECT * FROM invites WHERE token_hash = ? AND used_at IS NULL AND expires_at > datetime('now')", th);
  if (!inv) throw new HttpError(404, "招待リンクが無効か期限切れです");
  const p = passwordProblem(password ?? "");
  if (p) throw new HttpError(400, p);
  const h = await hashPassword(password);
  const existing = await first<{ id: number }>(c.env.DB, "SELECT id FROM users WHERE email = ?", inv.email);
  let id: number;
  if (existing) {
    id = existing.id;
    await run(c.env.DB, "UPDATE users SET password_hash = ?, password_salt = ?, name = ?, role = ?, active = 1 WHERE id = ?", h.hash, h.salt, inv.name, inv.role, id);
  } else {
    id = await insert(c.env.DB, "users", { email: inv.email, name: inv.name, role: inv.role, password_hash: h.hash, password_salt: h.salt });
  }
  await run(c.env.DB, "UPDATE invites SET used_at = datetime('now') WHERE token_hash = ?", th);
  await createSession(c, id, false);
  return c.json({ ok: true });
});

auth.post("/forgot", async (c) => {
  const { email } = await c.req.json<{ email: string }>();
  const u = await first<any>(c.env.DB, "SELECT id, name, email FROM users WHERE email = ? AND active = 1", (email ?? "").trim().toLowerCase());
  if (u) {
    const token = randomToken();
    await run(c.env.DB, "INSERT INTO password_resets (token_hash, user_id, expires_at) VALUES (?,?,?)", await sha256(token), u.id, iso(Date.now() + 3600_000));
    await sendMail(c.env, {
      purpose: "reset",
      to: u.email,
      subject: `[${c.env.APP_NAME}] パスワード再設定`,
      text: `${u.name} さん\n\n次のリンクから1時間以内にパスワードを再設定してください。\n${c.env.APP_URL || new URL(c.req.url).origin}/reset?token=${token}\n\n心当たりがない場合はこのメールを破棄してください。`,
    });
  }
  return c.json({ ok: true }); // 登録の有無は返さない
});

auth.post("/reset", async (c) => {
  const { token, password } = await c.req.json<{ token: string; password: string }>();
  const th = await sha256(token ?? "");
  const r = await first<any>(c.env.DB, "SELECT * FROM password_resets WHERE token_hash = ? AND used_at IS NULL AND expires_at > datetime('now')", th);
  if (!r) throw new HttpError(404, "リンクが無効か期限切れです");
  const p = passwordProblem(password ?? "");
  if (p) throw new HttpError(400, p);
  const h = await hashPassword(password);
  await run(c.env.DB, "UPDATE users SET password_hash = ?, password_salt = ?, failed_attempts = 0, locked_until = NULL WHERE id = ?", h.hash, h.salt, r.user_id);
  await run(c.env.DB, "UPDATE password_resets SET used_at = datetime('now') WHERE token_hash = ?", th);
  await run(c.env.DB, "DELETE FROM sessions WHERE user_id = ?", r.user_id);
  return c.json({ ok: true });
});

auth.post("/password", requireAuth(), async (c) => {
  const { current, next } = await c.req.json<{ current: string; next: string }>();
  const u = await first<any>(c.env.DB, "SELECT password_hash, password_salt FROM users WHERE id = ?", c.get("user").id);
  if (!u || !(await verifyPassword(current ?? "", u.password_hash, u.password_salt))) throw new HttpError(400, "現在のパスワードが違います");
  const p = passwordProblem(next ?? "");
  if (p) throw new HttpError(400, p);
  const h = await hashPassword(next);
  await run(c.env.DB, "UPDATE users SET password_hash = ?, password_salt = ? WHERE id = ?", h.hash, h.salt, c.get("user").id);
  await run(c.env.DB, "DELETE FROM sessions WHERE user_id = ? AND id != ?", c.get("user").id, c.get("sessionId"));
  await audit(c, "password.change", "users", c.get("user").id);
  return c.json({ ok: true });
});

export default auth;
