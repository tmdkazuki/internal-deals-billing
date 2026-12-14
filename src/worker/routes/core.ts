// ユーザー・取引先・要員・案件・ヒアリング・設定
import { Hono } from "hono";
import { atLeast, currentMonthJST } from "../../shared/calc";
import { randomToken, sha256 } from "../crypto";
import { all, audit, first, getSettings, insert, pick, run, update } from "../db";
import { HttpError, type AppEnv, type Ctx } from "../env";
import { mailEnabled, sendMail } from "../mail";
import { computeMonthly, dealScope, MONTHLY_SELECT, type MonthlyRow } from "../monthly";
import { requireRole } from "../auth";

const r = new Hono<AppEnv>();
const idParam = (c: Ctx) => Number(c.req.param("id"));

// ---------------- ユーザー ----------------
r.get("/users/options", async (c) =>
  c.json(await all(c.env.DB, "SELECT id, name, role FROM users WHERE active = 1 ORDER BY id")));

r.get("/users", requireRole("executive"), async (c) => {
  const users = await all(c.env.DB, "SELECT id, email, name, role, totp_enabled, active, created_at, locked_until FROM users ORDER BY id");
  const invites = await all(c.env.DB, "SELECT email, name, role, expires_at, created_at FROM invites WHERE used_at IS NULL AND expires_at > datetime('now') ORDER BY created_at DESC");
  return c.json({ users, invites });
});

r.post("/users/invite", requireRole("executive"), async (c) => {
  const b = await c.req.json<{ email: string; name: string; role: string }>();
  const email = (b.email ?? "").trim().toLowerCase();
  if (!email || !b.name) throw new HttpError(400, "メールアドレスと氏名を入力してください");
  if (!["member", "manager", "executive"].includes(b.role)) throw new HttpError(400, "権限が不正です");
  const token = randomToken();
  await run(c.env.DB, "INSERT INTO invites (token_hash, email, name, role, expires_at, created_by) VALUES (?,?,?,?,datetime('now','+7 days'),?)",
    await sha256(token), email, b.name.trim(), b.role, c.get("user").id);
  const link = `${c.env.APP_URL || new URL(c.req.url).origin}/invite?token=${token}`;
  const sent = await sendMail(c.env, {
    to: email,
    subject: `[${c.env.APP_NAME}] アカウントへの招待`,
    text: `${b.name} さん\n\n${c.get("user").name} さんから ${c.env.APP_NAME} に招待されました。\n7日以内に次のリンクからパスワードと2段階認証を設定してください。\n${link}\n`,
  });
  await audit(c, "user.invite", "users", null, { email, role: b.role });
  return c.json({ ok: true, link, sent });
});

r.patch("/users/:id", requireRole("executive"), async (c) => {
  const id = idParam(c);
  const b = await c.req.json<any>();
  const data = pick(b, ["name", "role", "active"]);
  if (data.role && !["member", "manager", "executive"].includes(String(data.role))) throw new HttpError(400, "権限が不正です");
  if (id === c.get("user").id && (data.role && data.role !== "executive" || data.active === 0)) throw new HttpError(400, "自分の権限は変更できません");
  await update(c.env.DB, "users", id, data, false);
  if (data.active === 0) await run(c.env.DB, "DELETE FROM sessions WHERE user_id = ?", id);
  await audit(c, "user.update", "users", id, data);
  return c.json({ ok: true });
});

r.post("/users/:id/reset-2fa", requireRole("executive"), async (c) => {
  const id = idParam(c);
  await run(c.env.DB, "UPDATE users SET totp_enabled = 0, totp_secret = NULL, totp_last_step = 0 WHERE id = ?", id);
  await run(c.env.DB, "DELETE FROM sessions WHERE user_id = ?", id);
  await audit(c, "user.reset2fa", "users", id);
  return c.json({ ok: true });
});

// ---------------- 取引先・要員 ----------------
const COMPANY_FIELDS = ["name", "kind", "address", "contact_name", "contact_email", "contact_phone", "billing_email", "billing_to", "notes"] as const;
const ENGINEER_FIELDS = ["name", "company_id", "contact_name", "contact_email", "skills", "notes"] as const;

r.get("/companies", async (c) => c.json(await all(c.env.DB,
  `SELECT c.*, (SELECT COUNT(*) FROM deals d WHERE d.client_company_id = c.id AND d.status = 'active') AS active_deals,
     (SELECT COUNT(*) FROM documents x WHERE x.company_id = c.id) AS documents
   FROM companies c ORDER BY c.name`)));
r.get("/companies/:id", async (c) => {
  const row = await first(c.env.DB, "SELECT * FROM companies WHERE id = ?", idParam(c));
  if (!row) throw new HttpError(404, "見つかりません");
  return c.json(row);
});
r.post("/companies", async (c) => {
  const data = pick(await c.req.json(), COMPANY_FIELDS);
  if (!data.name) throw new HttpError(400, "会社名を入力してください");
  const id = await insert(c.env.DB, "companies", data);
  await audit(c, "company.create", "companies", id);
  return c.json({ id });
});
r.put("/companies/:id", async (c) => {
  await update(c.env.DB, "companies", idParam(c), pick(await c.req.json(), COMPANY_FIELDS));
  await audit(c, "company.update", "companies", idParam(c));
  return c.json({ ok: true });
});
r.delete("/companies/:id", requireRole("manager"), async (c) => {
  const used = await first<{ n: number }>(c.env.DB, "SELECT (SELECT COUNT(*) FROM deals WHERE client_company_id = ?1) + (SELECT COUNT(*) FROM engineers WHERE company_id = ?1) + (SELECT COUNT(*) FROM invoices WHERE company_id = ?1) AS n", idParam(c));
  if (used && used.n > 0) throw new HttpError(400, "案件・要員・請求書で使われているため削除できません");
  await run(c.env.DB, "DELETE FROM companies WHERE id = ?", idParam(c));
  await audit(c, "company.delete", "companies", idParam(c));
  return c.json({ ok: true });
});

r.get("/engineers", async (c) => c.json(await all(c.env.DB,
  `SELECT e.*, c.name AS company_name,
     (SELECT COUNT(*) FROM deals d WHERE d.engineer_id = e.id AND d.status = 'active') AS active_deals
   FROM engineers e LEFT JOIN companies c ON c.id = e.company_id ORDER BY e.name`)));
r.post("/engineers", async (c) => {
  const data = pick(await c.req.json(), ENGINEER_FIELDS);
  if (!data.name) throw new HttpError(400, "要員名を入力してください");
  const id = await insert(c.env.DB, "engineers", data);
  await audit(c, "engineer.create", "engineers", id);
  return c.json({ id });
});
r.put("/engineers/:id", async (c) => {
  await update(c.env.DB, "engineers", idParam(c), pick(await c.req.json(), ENGINEER_FIELDS));
  await audit(c, "engineer.update", "engineers", idParam(c));
  return c.json({ ok: true });
});
r.delete("/engineers/:id", requireRole("manager"), async (c) => {
  const used = await first<{ n: number }>(c.env.DB, "SELECT COUNT(*) AS n FROM deals WHERE engineer_id = ?", idParam(c));
  if (used && used.n > 0) throw new HttpError(400, "案件で使われているため削除できません");
  await run(c.env.DB, "DELETE FROM engineers WHERE id = ?", idParam(c));
  return c.json({ ok: true });
});

// ---------------- 案件 ----------------
export const DEAL_FIELDS = [
  "code", "status", "project_name", "client_company_id", "client_contact", "engineer_id", "resource_contact",
  "sales_owner_id", "resource_owner_id", "co_owner", "commercial_flow",
  "price", "cost", "support_fee", "support_fee_payee", "support_fee_pay_day",
  "sales_incentive_owner_id", "sales_incentive_rate", "resource_incentive_owner_id", "resource_incentive_rate", "incentive_pay_lag",
  "c_settle_lower", "c_settle_upper", "c_under_rate", "c_over_rate",
  "r_settle_lower", "r_settle_upper", "r_under_rate", "r_over_rate",
  "client_pay_month_offset", "client_pay_day", "resource_pay_month_offset", "resource_pay_day",
  "client_contract_start", "client_contract_end", "client_renewal_date", "client_order_received_at", "client_text_evidence",
  "resource_contract_start", "resource_contract_end", "resource_renewal_date", "resource_order_sent_at", "resource_text_evidence",
  "renewal_status", "contract_docs_due", "submit_rules", "report_send_required", "report_send_condition", "other_conditions",
  "source_ref", "notes",
] as const;
/** インセンの担当・率はマネージャー以上だけが変更できる */
const INCENTIVE_FIELDS = ["sales_incentive_owner_id", "sales_incentive_rate", "resource_incentive_owner_id", "resource_incentive_rate"];
const NOT_NULL_DEFAULTS: Record<string, unknown> = {
  price: 0, cost: 0, support_fee: 0, sales_incentive_rate: 0, resource_incentive_rate: 0, incentive_pay_lag: 1,
  client_pay_month_offset: 1, client_pay_day: 31, resource_pay_month_offset: 1, resource_pay_day: 31,
  renewal_status: "未確認", report_send_required: 0, status: "active",
};

function dealData(c: Ctx, body: any) {
  const data = pick(body, DEAL_FIELDS);
  if (!atLeast(c.get("user").role, "manager")) for (const k of INCENTIVE_FIELDS) delete data[k];
  for (const [k, v] of Object.entries(NOT_NULL_DEFAULTS)) if (k in data && data[k] == null) data[k] = v;
  return data;
}

async function assertDealAccess(c: Ctx, id: number) {
  const scope = dealScope(c.get("user"));
  const d = await first<any>(c.env.DB, `SELECT d.* FROM deals d WHERE d.id = ? AND ${scope.sql}`, id, ...scope.params);
  if (!d) throw new HttpError(404, "案件が見つからないか、閲覧権限がありません");
  return d;
}
export { assertDealAccess };

r.get("/deals", async (c) => {
  const scope = dealScope(c.get("user"));
  const q = c.req.query("q") ?? "";
  const status = c.req.query("status") ?? "";
  const owner = c.req.query("owner") ?? "";
  const where = [scope.sql];
  const params: unknown[] = [...scope.params];
  if (q) {
    where.push("(d.project_name LIKE ? OR c.name LIKE ? OR e.name LIKE ? OR bp.name LIKE ? OR d.code LIKE ?)");
    params.push(...Array(5).fill(`%${q}%`));
  }
  if (status) { where.push("d.status = ?"); params.push(status); }
  if (owner) { where.push("(d.sales_owner_id = ? OR d.resource_owner_id = ?)"); params.push(Number(owner), Number(owner)); }
  const month = currentMonthJST();
  const rows = await all(c.env.DB,
    `SELECT d.*, c.name AS client_name, e.name AS engineer_name, bp.name AS bp_name,
        su.name AS sales_owner_name, ru.name AS resource_owner_name,
        (d.price - d.cost - d.support_fee) AS gross_profit,
        (SELECT COUNT(*) FROM documents x WHERE x.deal_id = d.id) AS documents,
        (SELECT m.id FROM monthly m WHERE m.deal_id = d.id AND m.month = ?) AS current_monthly_id
     FROM deals d
     LEFT JOIN companies c ON c.id = d.client_company_id
     LEFT JOIN engineers e ON e.id = d.engineer_id
     LEFT JOIN companies bp ON bp.id = e.company_id
     LEFT JOIN users su ON su.id = d.sales_owner_id
     LEFT JOIN users ru ON ru.id = d.resource_owner_id
     WHERE ${where.join(" AND ")}
     ORDER BY CASE d.status WHEN 'active' THEN 0 WHEN 'planned' THEN 1 ELSE 2 END, c.name, d.project_name`,
    month, ...params);
  return c.json(rows);
});

r.get("/deals/:id", async (c) => {
  const d = await assertDealAccess(c, idParam(c));
  const monthly = (await all<MonthlyRow>(c.env.DB, `${MONTHLY_SELECT} WHERE m.deal_id = ? ORDER BY m.month DESC`, d.id)).map(computeMonthly);
  const followups = await all(c.env.DB, "SELECT f.*, u.name AS owner_name FROM followups f LEFT JOIN users u ON u.id = f.owner_id WHERE f.deal_id = ? ORDER BY f.month DESC, f.side", d.id);
  const documents = await all(c.env.DB, "SELECT id, doc_type, side, status, signed_date, valid_from, valid_to, filename, size, notes, created_at FROM documents WHERE deal_id = ? OR (deal_id IS NULL AND company_id IN (?, (SELECT company_id FROM engineers WHERE id = ?))) ORDER BY created_at DESC", d.id, d.client_company_id, d.engineer_id);
  const hearing = await first(c.env.DB, "SELECT id, title FROM hearings WHERE deal_id = ?", d.id);
  return c.json({ deal: d, monthly, followups, documents, hearing });
});

r.post("/deals", async (c) => {
  const data = dealData(c, await c.req.json());
  if (!data.project_name) throw new HttpError(400, "案件名を入力してください");
  const id = await insert(c.env.DB, "deals", data);
  await audit(c, "deal.create", "deals", id);
  return c.json({ id });
});

r.put("/deals/:id", async (c) => {
  const id = idParam(c);
  await assertDealAccess(c, id);
  const data = dealData(c, await c.req.json());
  await update(c.env.DB, "deals", id, data);
  // 支援費・担当の変更は、未確定の月次・フォローにも反映
  if ("sales_owner_id" in data) await run(c.env.DB, "UPDATE followups SET owner_id = ? WHERE deal_id = ? AND side = 'client' AND recorded_at IS NULL", data.sales_owner_id, id);
  if ("resource_owner_id" in data) await run(c.env.DB, "UPDATE followups SET owner_id = ? WHERE deal_id = ? AND side = 'resource' AND recorded_at IS NULL", data.resource_owner_id, id);
  await audit(c, "deal.update", "deals", id, data);
  return c.json({ ok: true });
});

r.post("/deals/:id/copy", async (c) => {
  const d = await assertDealAccess(c, idParam(c));
  const data: Record<string, unknown> = {};
  for (const k of DEAL_FIELDS) data[k] = d[k];
  Object.assign(data, { project_name: `${d.project_name}（コピー）`, status: "planned", client_order_received_at: null, resource_order_sent_at: null, source_ref: null });
  const id = await insert(c.env.DB, "deals", data);
  await audit(c, "deal.copy", "deals", id, { from: d.id });
  return c.json({ id });
});

r.delete("/deals/:id", requireRole("executive"), async (c) => {
  const id = idParam(c);
  const inv = await first<{ n: number }>(c.env.DB, "SELECT COUNT(*) AS n FROM invoice_items WHERE deal_id = ?", id);
  if (inv && inv.n > 0) throw new HttpError(400, "請求書に載っている案件は削除できません（状態を「終了」にしてください）");
  await run(c.env.DB, "UPDATE hearings SET deal_id = NULL WHERE deal_id = ?", id);
  await run(c.env.DB, "DELETE FROM deals WHERE id = ?", id);
  await audit(c, "deal.delete", "deals", id);
  return c.json({ ok: true });
});

// ---------------- ヒアリング ----------------
const HEARING_FIELDS = [
  "kind", "status", "title", "company_id", "company_name", "contact", "owner_id", "background", "description",
  "skills_required", "skills_nice", "headcount", "start_date", "period", "location", "remote", "price_min", "price_max",
  "settlement", "payment_site", "commercial_flow", "interviews", "restrictions", "decision_maker", "competitors",
  "budget_kpi", "next_action", "next_action_date", "notes",
] as const;

r.get("/hearings", async (c) => {
  const member = c.get("user").role === "member";
  return c.json(await all(c.env.DB,
    `SELECT h.*, u.name AS owner_name, COALESCE(c.name, h.company_name) AS company_label FROM hearings h
       LEFT JOIN users u ON u.id = h.owner_id LEFT JOIN companies c ON c.id = h.company_id
      ${member ? "WHERE h.owner_id = ?" : ""} ORDER BY h.updated_at DESC`, ...(member ? [c.get("user").id] : [])));
});
async function getHearing(c: Ctx) {
  const h = await first<any>(c.env.DB, "SELECT * FROM hearings WHERE id = ?", idParam(c));
  if (!h) throw new HttpError(404, "見つかりません");
  if (c.get("user").role === "member" && h.owner_id !== c.get("user").id) throw new HttpError(403, "担当者のみ閲覧できます");
  return h;
}
r.get("/hearings/:id", async (c) => c.json(await getHearing(c)));
r.post("/hearings", async (c) => {
  const data = pick(await c.req.json(), HEARING_FIELDS);
  if (!data.title) throw new HttpError(400, "件名を入力してください");
  data.owner_id ??= c.get("user").id;
  const id = await insert(c.env.DB, "hearings", data);
  await audit(c, "hearing.create", "hearings", id);
  return c.json({ id });
});
r.put("/hearings/:id", async (c) => {
  await getHearing(c);
  await update(c.env.DB, "hearings", idParam(c), pick(await c.req.json(), HEARING_FIELDS));
  return c.json({ ok: true });
});
r.delete("/hearings/:id", requireRole("manager"), async (c) => {
  await run(c.env.DB, "DELETE FROM hearings WHERE id = ?", idParam(c));
  return c.json({ ok: true });
});
/** ヒアリング → 案件化（取引先が未登録なら作る） */
r.post("/hearings/:id/convert", async (c) => {
  const h = await getHearing(c);
  if (h.deal_id) return c.json({ id: h.deal_id });
  let companyId = h.company_id;
  if (!companyId && h.company_name) {
    const ex = await first<{ id: number }>(c.env.DB, "SELECT id FROM companies WHERE name = ?", h.company_name);
    companyId = ex?.id ?? (await insert(c.env.DB, "companies", { name: h.company_name, kind: h.kind === "engineer" ? "bp" : "client" }));
  }
  const notes = [
    h.description && `【業務内容】${h.description}`, h.skills_required && `【必須スキル】${h.skills_required}`,
    h.restrictions && `【制約】${h.restrictions}`, h.notes,
  ].filter(Boolean).join("\n");
  const id = await insert(c.env.DB, "deals", {
    project_name: h.title, status: "planned", client_company_id: h.kind === "project" ? companyId : null,
    client_contact: h.contact, sales_owner_id: h.owner_id, commercial_flow: h.commercial_flow,
    price: h.price_max ?? h.price_min ?? 0, client_contract_start: h.start_date, notes,
    other_conditions: [h.settlement && `精算：${h.settlement}`, h.payment_site && `支払サイト：${h.payment_site}`].filter(Boolean).join(" / ") || null,
  });
  await run(c.env.DB, "UPDATE hearings SET deal_id = ?, status = '成約', company_id = COALESCE(company_id, ?), updated_at = datetime('now') WHERE id = ?", id, companyId, h.id);
  await audit(c, "hearing.convert", "deals", id, { hearing: h.id });
  return c.json({ id });
});

// ---------------- 設定・操作ログ ----------------
r.get("/settings", async (c) => c.json({ ...(await getSettings(c.env)), _mailEnabled: mailEnabled(c.env), _appUrl: c.env.APP_URL }));
r.put("/settings", requireRole("executive"), async (c) => {
  const b = await c.req.json<Record<string, string>>();
  const keys = new Set((await all<{ key: string }>(c.env.DB, "SELECT key FROM settings")).map((x) => x.key));
  const stmts = Object.entries(b).filter(([k]) => keys.has(k)).map(([k, v]) => c.env.DB.prepare("UPDATE settings SET value = ? WHERE key = ?").bind(String(v ?? ""), k));
  if (stmts.length) await c.env.DB.batch(stmts);
  await audit(c, "settings.update", "settings", null, b);
  return c.json({ ok: true });
});
r.get("/audit", requireRole("executive"), async (c) => c.json(await all(c.env.DB,
  "SELECT a.*, u.name AS user_name FROM audit_logs a LEFT JOIN users u ON u.id = a.user_id ORDER BY a.id DESC LIMIT 300")));

export default r;
