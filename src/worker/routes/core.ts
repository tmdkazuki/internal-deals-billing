// ユーザー・取引先・要員・案件・ヒアリング・設定
import { Hono } from "hono";
import { atLeast, currentMonthJST } from "../../shared/calc";
import { randomToken, sha256 } from "../crypto";
import { all, audit, first, getSettings, insert, pick, run, update } from "../db";
import { HttpError, type AppEnv, type Ctx } from "../env";
import { MAIL_PURPOSE_LABEL, mailEnabled, mailFrom, sendMail, sendMailDetailed, type MailPurpose } from "../mail";
import { companyDocSql, DEAL_CONTRACT_COLUMNS } from "../contracts";
import { canEditRow, computeMonthly, DEAL_DUE_FIELDS, dealScope, dueDatesFor, DUE_KINDS, MONTHLY_SELECT, stripIncentive, type MonthlyRow } from "../monthly";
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
  if (await first(c.env.DB, "SELECT id FROM users WHERE email = ?", email)) throw new HttpError(400, "このメールアドレスはすでに登録されています");
  // 同じアドレスへの古い招待リンクは無効にする（再送したら最新のリンクだけが使える）
  await run(c.env.DB, "UPDATE invites SET expires_at = datetime('now') WHERE email = ? AND used_at IS NULL AND expires_at > datetime('now')", email);
  const token = randomToken();
  await run(c.env.DB, "INSERT INTO invites (token_hash, email, name, role, expires_at, created_by) VALUES (?,?,?,?,datetime('now','+7 days'),?)",
    await sha256(token), email, b.name.trim(), b.role, c.get("user").id);
  const link = `${c.env.APP_URL || new URL(c.req.url).origin}/invite?token=${token}`;
  const mail = await sendMailDetailed(c.env, {
    purpose: "invite",
    to: email,
    subject: `[${c.env.APP_NAME}] アカウントへの招待`,
    text: `${b.name} さん\n\n${c.get("user").name} さんから ${c.env.APP_NAME} に招待されました。\n7日以内に次のリンクからパスワードと2段階認証を設定してください。\n${link}\n`,
  });
  await audit(c, "user.invite", "users", null, { email, role: b.role, mailed: mail.ok });
  return c.json({ ok: true, link, to: email, sent: mail.ok, mailError: mail.ok ? null : mail.error });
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
const COMPANY_FIELDS = ["name", "kind", "address", "contact_name", "contact_email", "contact_phone", "billing_email", "billing_to", "notes", "nda_required"] as const;
const ENGINEER_FIELDS = ["name", "company_id", "contact_name", "contact_email", "skills", "notes"] as const;

function companyData(body: Record<string, unknown>) {
  const data = pick(body, COMPANY_FIELDS);
  if ("nda_required" in data) data.nda_required = data.nda_required === 0 || data.nda_required === "0" || data.nda_required === false ? 0 : 1;
  return data;
}

r.get("/companies", async (c) => c.json(await all(c.env.DB,
  `SELECT c.*, (SELECT COUNT(*) FROM deals d WHERE d.client_company_id = c.id AND d.status = 'active') AS active_deals,
     (SELECT COUNT(*) FROM deals d JOIN engineers e ON e.id = d.engineer_id WHERE e.company_id = c.id AND d.status = 'active') AS active_bp_deals,
     (SELECT COUNT(*) FROM documents x WHERE x.company_id = c.id) AS documents,
     ${companyDocSql("c.id", "基本契約書")} AS has_basic,
     ${companyDocSql("c.id", "秘密保持契約書")} AS has_nda
   FROM companies c ORDER BY c.name`)));
r.get("/companies/:id", async (c) => {
  const row = await first(c.env.DB, "SELECT * FROM companies WHERE id = ?", idParam(c));
  if (!row) throw new HttpError(404, "見つかりません");
  return c.json(row);
});
r.post("/companies", async (c) => {
  const data = companyData(await c.req.json());
  if (!data.name) throw new HttpError(400, "会社名を入力してください");
  const id = await insert(c.env.DB, "companies", data);
  await audit(c, "company.create", "companies", id);
  return c.json({ id });
});
r.put("/companies/:id", async (c) => {
  await update(c.env.DB, "companies", idParam(c), companyData(await c.req.json()));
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
  "sales_owner_id", "resource_owner_id", "commercial_flow",
  "price", "cost", "support_fee", "support_fee_payee", "support_fee_pay_offset", "support_fee_pay_dom",
  "c_settle_lower", "c_settle_upper", "c_under_rate", "c_over_rate",
  "r_settle_lower", "r_settle_upper", "r_under_rate", "r_over_rate",
  "client_pay_month_offset", "client_pay_day", "resource_pay_month_offset", "resource_pay_day",
  "client_contract_start", "client_contract_end", "client_order_received_at", "client_text_evidence",
  "resource_contract_start", "resource_contract_end", "resource_text_evidence",
  ...DEAL_DUE_FIELDS,
  "renewal_status", "contract_docs_due", "submit_rules", "other_conditions",
  "c_settle_unit", "c_settle_fixed", "r_settle_unit", "r_settle_fixed",
  "source_ref", "notes",
] as const;
/** インセン関連（インセンティブ画面から経営メンバーのみ変更） */
export const DEAL_INCENTIVE_FIELDS = ["sales_incentive_owner_id", "sales_incentive_rate_override", "resource_incentive_owner_id", "resource_incentive_rate_override", "incentive_pay_lag"] as const;
const NOT_NULL_DEFAULTS: Record<string, unknown> = {
  price: 0, cost: 0, support_fee: 0, support_fee_pay_offset: 1, support_fee_pay_dom: 31,
  client_pay_month_offset: 1, client_pay_day: 31, resource_pay_month_offset: 1, resource_pay_day: 31,
  renewal_status: "未確認", status: "active", c_settle_fixed: 0, r_settle_fixed: 0,
};

/** 時刻の項目（*_time）は HH:MM だけ受け付ける */
export function assertTimes(data: Record<string, unknown>) {
  for (const [k, v] of Object.entries(data)) {
    if (k.endsWith("_time") && v != null && !/^([01]\d|2[0-3]):[0-5]\d$/.test(String(v))) throw new HttpError(400, "時刻は「17:00」のように入力してください");
  }
}

function dealData(c: Ctx, body: any) {
  const data = pick(body, DEAL_FIELDS);
  for (const [k, v] of Object.entries(NOT_NULL_DEFAULTS)) if (k in data && data[k] == null) data[k] = v;
  assertTimes(data);
  for (const k of ["c_settle_unit", "r_settle_unit"]) {
    if (data[k] == null) continue;
    const n = Number(data[k]);
    if (!Number.isInteger(n) || n < 0 || n > 90) throw new HttpError(400, "精算単位は 0〜90 分の整数で入力してください");
    data[k] = n;
  }
  for (const k of ["c_settle_fixed", "r_settle_fixed"]) if (k in data) data[k] = data[k] ? 1 : 0;
  return data;
}

async function assertDealAccess(c: Ctx, id: number) {
  const scope = dealScope(c.get("user"));
  const d = await first<any>(c.env.DB, `SELECT d.* FROM deals d WHERE d.id = ? AND ${scope.sql}`, id, ...scope.params);
  if (!d) {
    if (await first(c.env.DB, "SELECT id FROM deals WHERE id = ?", id)) throw new HttpError(403, "この案件を操作（編集・複製・削除・月次の入力）できるのは、自分が登録した人・案件担当・要員担当の人とマネージャー以上です");
    throw new HttpError(404, "案件が見つかりません");
  }
  return d;
}
/** 閲覧：案件は全員が見られる（編集・入力は assertDealAccess で担当者に限る） */
async function assertDealView(c: Ctx, id: number) {
  const d = await first<any>(c.env.DB, "SELECT d.* FROM deals d WHERE d.id = ?", id);
  if (!d) throw new HttpError(404, "案件が見つかりません");
  return d;
}
export { assertDealAccess, assertDealView };

r.get("/deals", async (c) => {
  // 案件一覧は権限にかかわらず全件を表示する
  const q = c.req.query("q") ?? "";
  const status = c.req.query("status") ?? "";
  const owner = c.req.query("owner") ?? "";
  const where = ["1=1"];
  const params: unknown[] = [];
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
        (SELECT m.id FROM monthly m WHERE m.deal_id = d.id AND m.month = ?) AS current_monthly_id,
        ${DEAL_CONTRACT_COLUMNS}
     FROM deals d
     LEFT JOIN companies c ON c.id = d.client_company_id
     LEFT JOIN engineers e ON e.id = d.engineer_id
     LEFT JOIN companies bp ON bp.id = e.company_id
     LEFT JOIN users su ON su.id = d.sales_owner_id
     LEFT JOIN users ru ON ru.id = d.resource_owner_id
     WHERE ${where.join(" AND ")}
     ORDER BY CASE d.status WHEN 'active' THEN 0 WHEN 'planned' THEN 1 ELSE 2 END, c.name, d.project_name`,
    month, ...params);
  return c.json(rows.map(stripIncentive));
});

/** 削除した案件（30日以内のもの） */
r.get("/deals/trash", async (c) => {
  const scope = trashScope(c);
  return c.json(await all(c.env.DB,
    `SELECT t.id, t.deal_id, t.project_name, t.client_name, t.engineer_name, t.deleted_at, t.expires_at,
        du.name AS deleted_by_name, cu.name AS created_by_name
     FROM deleted_deals t LEFT JOIN users du ON du.id = t.deleted_by LEFT JOIN users cu ON cu.id = t.created_by
     WHERE t.expires_at > datetime('now') AND ${scope.sql} ORDER BY t.deleted_at DESC`, ...scope.params));
});

r.get("/deals/:id", async (c) => {
  const d = await assertDealView(c, idParam(c));
  const monthly = (await all<MonthlyRow>(c.env.DB, `${MONTHLY_SELECT} WHERE m.deal_id = ? ORDER BY m.month DESC`, d.id)).map(computeMonthly).map(stripIncentive);
  const followups = await all(c.env.DB, "SELECT f.*, u.name AS owner_name FROM followups f LEFT JOIN users u ON u.id = f.owner_id WHERE f.deal_id = ? ORDER BY f.month DESC, f.side", d.id);
  const documents = await all(c.env.DB, "SELECT id, deal_id, doc_type, side, status, signed_date, valid_from, valid_to, filename, size, notes, created_at, sent_at, sent_to FROM documents WHERE deal_id = ? OR (deal_id IS NULL AND company_id IN (?, (SELECT company_id FROM engineers WHERE id = ?))) ORDER BY created_at DESC", d.id, d.client_company_id, d.engineer_id);
  const contracts = await first(c.env.DB, `SELECT ${DEAL_CONTRACT_COLUMNS} FROM deals d LEFT JOIN engineers e ON e.id = d.engineer_id WHERE d.id = ?`, d.id);
  return c.json({ deal: stripIncentive(d), monthly, followups, documents, contracts });
});

/** メンバーは自分が案件担当か要員担当のどちらかでないといけない（外れると以後見えなくなるため） */
function assertMemberOwns(c: Ctx, data: Record<string, unknown>, current?: Record<string, unknown>) {
  const u = c.get("user");
  if (u.role !== "member") return;
  const so = "sales_owner_id" in data ? data.sales_owner_id : current?.sales_owner_id;
  const ro = "resource_owner_id" in data ? data.resource_owner_id : current?.resource_owner_id;
  if (!current && so == null && ro !== u.id) { data.sales_owner_id = u.id; return; }
  if (Number(so) !== u.id && Number(ro) !== u.id)
    throw new HttpError(400, "メンバーは自分を「案件担当（自社）」か「要員担当（自社）」にした案件だけ登録・変更できます");
}

r.post("/deals", async (c) => {
  const body = await c.req.json<Record<string, unknown>>();
  const data = dealData(c, body);
  if (!data.project_name) throw new HttpError(400, "案件名を入力してください");
  assertMemberOwns(c, data);
  // 複製から保存したとき：画面に出さないインセン設定は元の案件から写す（元の案件を編集できる人だけ）
  const copyFrom = Number(body.copy_from) || null;
  if (copyFrom) {
    const src = await assertDealAccess(c, copyFrom);
    for (const k of DEAL_INCENTIVE_FIELDS) data[k] = src[k];
  }
  data.created_by = c.get("user").id;
  const id = await insert(c.env.DB, "deals", data);
  await audit(c, copyFrom ? "deal.duplicate" : "deal.create", "deals", id, copyFrom ? { from: copyFrom } : undefined);
  return c.json({ id });
});

r.put("/deals/:id", async (c) => {
  const id = idParam(c);
  const cur = await assertDealAccess(c, id);
  const data = dealData(c, await c.req.json());
  assertMemberOwns(c, data, cur);
  await update(c.env.DB, "deals", id, data);
  // 期限の設定を変えたら、まだ済んでいない月次の期限を引き直す
  if (DEAL_DUE_FIELDS.some((f) => f in data)) {
    const s = await getSettings(c.env);
    const deal = { ...cur, ...data };
    const rows = await all<any>(c.env.DB, "SELECT * FROM monthly WHERE deal_id = ?", id);
    const stmts: D1PreparedStatement[] = [];
    for (const m of rows) {
      const due = dueDatesFor(m.month, deal, s);
      for (const k of DUE_KINDS) {
        if (!m[k.done] && (m[`${k.col}_due`] !== due[`${k.col}_due`] || (m[`${k.col}_due_time`] ?? null) !== due[`${k.col}_due_time`]))
          stmts.push(c.env.DB.prepare(`UPDATE monthly SET ${k.col}_due = ?, ${k.col}_due_time = ? WHERE id = ?`).bind(due[`${k.col}_due`], due[`${k.col}_due_time`], m.id));
      }
    }
    if (stmts.length) await c.env.DB.batch(stmts);
  }
  // 支援費・担当の変更は、未確定の月次・フォローにも反映
  if ("sales_owner_id" in data) await run(c.env.DB, "UPDATE followups SET owner_id = ? WHERE deal_id = ? AND side = 'client' AND recorded_at IS NULL", data.sales_owner_id, id);
  if ("resource_owner_id" in data) await run(c.env.DB, "UPDATE followups SET owner_id = ? WHERE deal_id = ? AND side = 'resource' AND recorded_at IS NULL", data.resource_owner_id, id);
  await audit(c, "deal.update", "deals", id, data);
  return c.json({ ok: true });
});

const TRASH_DAYS = 30;

/** 削除：月次・フォローごとゴミ箱へ移す（30日以内なら復元できる）。
 *  メンバーは自分が登録した案件だけ、マネージャー以上はすべての案件を削除できる */
r.delete("/deals/:id", async (c) => {
  const id = idParam(c);
  const u = c.get("user");
  const d = await assertDealView(c, id);
  if (!canEditRow(u, d))
    throw new HttpError(403, "メンバーは自分が登録した案件か、担当（案件担当・要員担当）の案件だけ削除できます");
  const inv = await first<{ n: number }>(c.env.DB, "SELECT COUNT(*) AS n FROM invoice_items WHERE deal_id = ?", id);
  if (inv && inv.n > 0) throw new HttpError(400, "請求書に載っている案件は削除できません（状態を「終了」にしてください）");
  const snapshot = {
    deal: d,
    monthly: await all(c.env.DB, "SELECT * FROM monthly WHERE deal_id = ?", id),
    followups: await all(c.env.DB, "SELECT * FROM followups WHERE deal_id = ?", id),
    documentIds: (await all<{ id: number }>(c.env.DB, "SELECT id FROM documents WHERE deal_id = ?", id)).map((x) => x.id),
  };
  const names = await first<{ client_name: string | null; engineer_name: string | null }>(c.env.DB,
    "SELECT (SELECT name FROM companies WHERE id = ?) AS client_name, (SELECT name FROM engineers WHERE id = ?) AS engineer_name",
    d.client_company_id, d.engineer_id);
  const db = c.env.DB;
  // ゴミ箱への保存と削除を1つのトランザクションで行う
  await db.batch([
    db.prepare(`INSERT INTO deleted_deals (deal_id, project_name, client_name, engineer_name, sales_owner_id, resource_owner_id, created_by, snapshot, deleted_by, expires_at)
      VALUES (?,?,?,?,?,?,?,?,?, datetime('now', '+${TRASH_DAYS} days'))`)
      .bind(id, d.project_name, names?.client_name ?? null, names?.engineer_name ?? null, d.sales_owner_id, d.resource_owner_id, d.created_by ?? null, JSON.stringify(snapshot), u.id),
    db.prepare("UPDATE hearings SET deal_id = NULL WHERE deal_id = ?").bind(id),
    db.prepare("DELETE FROM deals WHERE id = ?").bind(id),
  ]);
  await audit(c, "deal.delete", "deals", id, { project_name: d.project_name, client: names?.client_name, engineer: names?.engineer_name, monthly: snapshot.monthly.length, restorable_days: TRASH_DAYS });
  return c.json({ ok: true, restorableDays: TRASH_DAYS });
});

/** ゴミ箱の行を見てよいか：マネージャー以上はすべて、メンバーは自分が削除・登録・担当した案件 */
function trashScope(c: Ctx) {
  const u = c.get("user");
  if (atLeast(u.role, "manager")) return { sql: "1=1", params: [] as unknown[] };
  return { sql: "(t.deleted_by = ? OR t.created_by = ? OR t.sales_owner_id = ? OR t.resource_owner_id = ?)", params: [u.id, u.id, u.id, u.id] };
}

r.post("/deals/trash/:tid/restore", async (c) => {
  const tid = Number(c.req.param("tid"));
  const scope = trashScope(c);
  const t = await first<any>(c.env.DB, `SELECT t.* FROM deleted_deals t WHERE t.id = ? AND t.expires_at > datetime('now') AND ${scope.sql}`, tid, ...scope.params);
  if (!t) throw new HttpError(404, "復元できる案件が見つかりません（削除から30日を過ぎると復元できません）");
  if (await first(c.env.DB, "SELECT id FROM deals WHERE id = ?", t.deal_id)) throw new HttpError(400, "この案件はすでに復元されています");
  const snap = JSON.parse(t.snapshot) as { deal: Record<string, unknown>; monthly: Record<string, unknown>[]; followups: Record<string, unknown>[]; documentIds: number[] };
  const db = c.env.DB;
  const cols = async (table: string) => new Set((await all<{ name: string }>(db, `SELECT name FROM pragma_table_info('${table}')`)).map((x) => x.name));
  const dealCols = await cols("deals"), monthlyCols = await cols("monthly"), followCols = await cols("followups");
  // 削除後に消えた取引先・要員・ユーザーへの参照は外す（外した項目は知らせる）
  const deal = { ...snap.deal };
  const cleared: string[] = [];
  const refs: [string, string, string][] = [
    ["client_company_id", "companies", "案件会社"], ["engineer_id", "engineers", "要員"],
    ["sales_owner_id", "users", "案件担当"], ["resource_owner_id", "users", "要員担当"],
    ["sales_incentive_owner_id", "users", "案件側インセン担当"], ["resource_incentive_owner_id", "users", "要員側インセン担当"], ["created_by", "users", "登録者"],
  ];
  for (const [k, table, label] of refs) {
    if (deal[k] != null && !(await first(db, `SELECT id FROM ${table} WHERE id = ?`, deal[k]))) { deal[k] = null; cleared.push(label); }
  }
  const ins = (table: string, row: Record<string, unknown>, allowed: Set<string>) => {
    const keys = Object.keys(row).filter((k) => allowed.has(k));
    return db.prepare(`INSERT INTO ${table} (${keys.join(",")}) VALUES (${keys.map(() => "?").join(",")})`).bind(...keys.map((k) => row[k] ?? null));
  };
  const stmts = [ins("deals", deal, dealCols)];
  for (const m of snap.monthly) stmts.push(ins("monthly", m, monthlyCols));
  for (const f of snap.followups) {
    const row = { ...f };
    if (row.owner_id != null && !(await first(db, "SELECT id FROM users WHERE id = ?", row.owner_id))) row.owner_id = null;
    stmts.push(ins("followups", row, followCols));
  }
  for (const docId of snap.documentIds ?? []) stmts.push(db.prepare("UPDATE documents SET deal_id = ? WHERE id = ? AND deal_id IS NULL").bind(t.deal_id, docId));
  stmts.push(db.prepare("DELETE FROM deleted_deals WHERE id = ?").bind(tid));
  await db.batch(stmts);
  await audit(c, "deal.restore", "deals", t.deal_id, { project_name: t.project_name, cleared });
  return c.json({ ok: true, id: t.deal_id, cleared });
});

// ---------------- 設定・操作ログ ----------------
r.get("/settings", async (c) => c.json({ ...(await getSettings(c.env)), _mailEnabled: await mailEnabled(c.env), _hasMailKey: !!c.env.RESEND_API_KEY, _envMailFrom: c.env.MAIL_FROM, _appUrl: c.env.APP_URL }));
/** テストメールを自分宛てに送る */
r.post("/settings/test-mail", requireRole("executive"), async (c) => {
  const user = c.get("user");
  const b = await c.req.json<{ purpose?: MailPurpose }>().catch(() => ({} as { purpose?: MailPurpose }));
  const purpose: MailPurpose = b.purpose && b.purpose in MAIL_PURPOSE_LABEL ? b.purpose : "notice";
  const label = MAIL_PURPOSE_LABEL[purpose];
  const r2 = await sendMailDetailed(c.env, {
    purpose,
    to: user.email,
    subject: `[${c.env.APP_NAME}] テストメール（${label}用）`,
    text: `${user.name} さん\n\n「${label}」用のメール送信の設定は正常です。\nこのメールの差出人・返信先が、${label}のメールで使われます。\n${c.env.APP_URL || ""}`,
  });
  if (!r2.ok) throw new HttpError(502, `送信できませんでした：${r2.error}`);
  return c.json({ ok: true, to: user.email, from: await mailFrom(c.env, purpose) });
});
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
