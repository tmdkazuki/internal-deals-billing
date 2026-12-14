// インセンティブ：閲覧はマネージャー以上、設定の変更は経営メンバーのみ
import { Hono } from "hono";
import { addMonths, currentMonthJST } from "../../shared/calc";
import { requireRole } from "../auth";
import { all, audit, first, getSettings, pick, run, update } from "../db";
import { HttpError, type AppEnv, type Ctx } from "../env";
import { computeMonthly, MONTHLY_SELECT, type MonthlyRow } from "../monthly";
import { DEAL_INCENTIVE_FIELDS } from "./core";

const r = new Hono<AppEnv>();
r.use("*", requireRole("manager"));
const exec = requireRole("executive");
const idParam = (c: Ctx) => Number(c.req.param("id"));

/** 率：null（未設定）か 0〜1 の小数 */
function rate(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0 || n > 1) throw new HttpError(400, "率は 0〜100% で入力してください");
  return Math.round(n * 100000) / 100000;
}

r.get("/config", async (c) => {
  const s = await getSettings(c.env);
  const users = await all(c.env.DB, "SELECT id, name, role, active, incentive_sales_rate, incentive_resource_rate FROM users ORDER BY active DESC, id");
  const deals = await all(c.env.DB,
    `SELECT d.id, d.code, d.status, d.project_name, c.name AS client_name, e.name AS engineer_name,
        d.sales_owner_id, d.resource_owner_id, d.sales_incentive_owner_id, d.resource_incentive_owner_id,
        d.sales_incentive_rate_override, d.resource_incentive_rate_override, d.incentive_pay_lag,
        (d.price - d.cost - d.support_fee) AS gross_profit
       FROM deals d LEFT JOIN companies c ON c.id = d.client_company_id LEFT JOIN engineers e ON e.id = d.engineer_id
      ORDER BY CASE d.status WHEN 'active' THEN 0 WHEN 'planned' THEN 1 ELSE 2 END, c.name, d.project_name`);
  return c.json({
    defaults: { sales: Number(s.default_sales_incentive_rate || 0), resource: Number(s.default_resource_incentive_rate || 0) },
    users, deals, canEdit: c.get("user").role === "executive",
  });
});

/** 全体の既定値（個人の率が未設定の人に使う） */
r.put("/defaults", exec, async (c) => {
  const b = await c.req.json<{ sales: unknown; resource: unknown }>();
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE settings SET value = ? WHERE key = 'default_sales_incentive_rate'").bind(String(rate(b.sales) ?? 0)),
    c.env.DB.prepare("UPDATE settings SET value = ? WHERE key = 'default_resource_incentive_rate'").bind(String(rate(b.resource) ?? 0)),
  ]);
  await audit(c, "incentive.defaults", "settings", null, b);
  return c.json({ ok: true });
});

/** 個人ごとの率（案件側・要員側）。まとめて保存できる */
r.put("/users", exec, async (c) => {
  const b = await c.req.json<{ rates: { id: number; sales: unknown; resource: unknown }[] }>();
  if (!Array.isArray(b.rates)) throw new HttpError(400, "rates が必要です");
  const stmts = b.rates.map((x) => c.env.DB.prepare("UPDATE users SET incentive_sales_rate = ?, incentive_resource_rate = ? WHERE id = ?").bind(rate(x.sales), rate(x.resource), Number(x.id)));
  if (stmts.length) await c.env.DB.batch(stmts);
  await audit(c, "incentive.users", "users", null, b.rates);
  return c.json({ ok: true });
});

/** 案件ごとのインセン担当・率の上書き・報酬支払月 */
r.put("/deals/:id", exec, async (c) => {
  const id = idParam(c);
  if (!(await first(c.env.DB, "SELECT id FROM deals WHERE id = ?", id))) throw new HttpError(404, "案件が見つかりません");
  const data = pick(await c.req.json(), DEAL_INCENTIVE_FIELDS);
  for (const k of ["sales_incentive_rate_override", "resource_incentive_rate_override"]) if (k in data) data[k] = rate(data[k]);
  if ("incentive_pay_lag" in data) data.incentive_pay_lag = Math.max(0, Math.min(12, Number(data.incentive_pay_lag ?? 1) || 0));
  await update(c.env.DB, "deals", id, data);
  await audit(c, "incentive.deal", "deals", id, data);
  return c.json({ ok: true });
});

/** 月次ごとの報酬支払月（予定・調整） */
r.patch("/monthly/:id", exec, async (c) => {
  const { incentive_pay_month } = await c.req.json<{ incentive_pay_month: string | null }>();
  if (incentive_pay_month && !/^\d{4}-\d{2}$/.test(incentive_pay_month)) throw new HttpError(400, "月の形式が不正です");
  await run(c.env.DB, "UPDATE monthly SET incentive_pay_month = ?, updated_at = datetime('now') WHERE id = ?", incentive_pay_month || null, idParam(c));
  await audit(c, "incentive.payMonth", "monthly", idParam(c), { incentive_pay_month });
  return c.json({ ok: true });
});

/** 集計：basis=pay なら報酬支払月で、target なら対象月で */
r.get("/report", async (c) => {
  const from = c.req.query("from") || addMonths(currentMonthJST(), -5);
  const to = c.req.query("to") || currentMonthJST();
  const basis = c.req.query("basis") === "target" ? "target" : "pay";
  const col = basis === "pay" ? "COALESCE(m.incentive_pay_month, m.month)" : "m.month";
  const rows = (await all<MonthlyRow>(c.env.DB, `${MONTHLY_SELECT} WHERE ${col} BETWEEN ? AND ? ORDER BY m.month`, from, to)).map(computeMonthly);
  const users = await all<{ id: number; name: string }>(c.env.DB, "SELECT id, name FROM users");
  const name = (id: number | null) => users.find((u) => u.id === id)?.name ?? "担当未割当";
  const lines: any[] = [];
  for (const x of rows) {
    const key = basis === "pay" ? x.incentive_pay_month ?? x.month : x.month;
    for (const o of x.profit.byOwner) {
      lines.push({
        month: key, target_month: x.month, monthly_id: x.id, pay_month: x.incentive_pay_month,
        user_id: o.ownerId, user_name: name(o.ownerId), incentive_user_id: o.incentiveOwnerId, incentive_user_name: name(o.incentiveOwnerId),
        side: o.side === "sales" ? "案件側" : "要員側", deal_id: x.deal_id, project_name: x.project_name, engineer_name: x.engineer_name,
        client_name: x.client_name, gross: x.profit.grossProfit, profit: o.profit,
        rate: o.side === "sales" ? x.sales_incentive_rate : x.resource_incentive_rate, incentive: o.incentive,
      });
    }
  }
  return c.json({ from, to, basis, lines });
});

export default r;
