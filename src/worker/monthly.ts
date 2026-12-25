// 月次行・フォロー行の自動作成と、月次の金額・粗利・インセンの算出
import { addMonths, calcProfit, costTerms, dayOf, salesTerms, settle, type ProfitResult } from "../shared/calc";
import { all, getSettings } from "./db";
import type { Env, SessionUser } from "./env";
import { atLeast } from "../shared/calc";

/** メンバーの「自分の案件」＝案件担当・要員担当か、自分が登録した案件（編集・複製・削除・月次入力ができる範囲） */
export function dealScope(user: SessionUser, alias = "d"): { sql: string; params: unknown[] } {
  if (atLeast(user.role, "manager")) return { sql: "1=1", params: [] };
  return {
    sql: `(${alias}.sales_owner_id = ? OR ${alias}.resource_owner_id = ? OR ${alias}.created_by = ?)`,
    params: [user.id, user.id, user.id],
  };
}

/** メンバーがその案件（または月次行）を編集できるか */
export function canEditRow(user: SessionUser, r: { sales_owner_id?: number | null; resource_owner_id?: number | null; created_by?: number | null; deal_created_by?: number | null }) {
  return atLeast(user.role, "manager") || r.sales_owner_id === user.id || r.resource_owner_id === user.id || (r.created_by ?? r.deal_created_by) === user.id;
}

/** その月に稼働している案件（契約期間が重なる・期間未入力で稼働中） */
export function activeInMonthSql(month: string) {
  const start = `${month}-01`;
  const end = dayOf(month, 31);
  return {
    sql: `d.status != 'planned' AND (
      COALESCE(d.client_contract_start, d.resource_contract_start, '0000-00-00') <= ? AND
      (COALESCE(d.client_contract_end, d.resource_contract_end) IS NULL AND d.status = 'active'
        OR COALESCE(d.client_contract_end, d.resource_contract_end) >= ?))`,
    params: [end, start],
  };
}

/** 作業報告書・請求書の期限の種類（monthly の列名の頭と、設定キー・案件の上書き列の名前） */
export const DUE_KINDS = [
  { col: "report_received", setting: "due_report_received", def: 3, done: "report_received_at" },
  { col: "report_sent", setting: "due_report_sent", def: 5, done: "report_sent_at" },
  { col: "bp_invoice", setting: "due_bp_invoice", def: 5, done: "bp_invoice_received_at" },
  { col: "client_invoice", setting: "due_client_invoice", def: 7, done: "client_invoice_sent_at" },
] as const;
export const DEAL_DUE_FIELDS = DUE_KINDS.flatMap((k) => [`${k.setting}_offset`, `${k.setting}_day`, `${k.setting}_time`]);

/** 案件の上書き → 設定の既定値（翌月◯日）の順に、その月の期限日（と時刻）を決める */
export function dueDatesFor(month: string, deal: Record<string, any>, s: Record<string, string>): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  for (const k of DUE_KINDS) {
    const off = deal[`${k.setting}_offset`];
    const day = deal[`${k.setting}_day`];
    out[`${k.col}_due_time`] = deal[`${k.setting}_time`] || null;
    out[`${k.col}_due`] = dayOf(addMonths(month, off == null ? 1 : Number(off)), day == null ? (Number(s[k.setting]) || k.def) : Number(day));
  }
  return out;
}

/** 対象月の月次行・フォロー行を（無ければ）作る。期限は設定の「翌月◯日」「当月◯日」から */
export async function ensureMonth(env: Env, month: string): Promise<number> {
  const s = await getSettings(env);
  const n = (k: string, d: number) => Number(s[k]) || d;
  const act = activeInMonthSql(month);
  const deals = await all<{ id: number; sales_owner_id: number | null; resource_owner_id: number | null; client_contact: string | null; resource_contact: string | null; engineer_contact: string | null; incentive_pay_lag: number; [k: string]: any }>(
    env.DB,
    `SELECT d.id, d.sales_owner_id, d.resource_owner_id, d.client_contact, d.resource_contact, e.contact_name AS engineer_contact, d.incentive_pay_lag,
        ${DEAL_DUE_FIELDS.map((f) => `d.${f}`).join(", ")}
       FROM deals d LEFT JOIN engineers e ON e.id = d.engineer_id WHERE ${act.sql}`,
    ...act.params,
  );
  const stmts: D1PreparedStatement[] = [];
  for (const d of deals) {
    const due = dueDatesFor(month, d, s);
    stmts.push(
      env.DB.prepare(
        `INSERT OR IGNORE INTO monthly (deal_id, month, incentive_pay_month, report_received_due, report_sent_due, bp_invoice_due, client_invoice_due,
           report_received_due_time, report_sent_due_time, bp_invoice_due_time, client_invoice_due_time)
         VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      ).bind(
        d.id, month, addMonths(month, d.incentive_pay_lag ?? 1),
        due.report_received_due, due.report_sent_due, due.bp_invoice_due, due.client_invoice_due,
        due.report_received_due_time, due.report_sent_due_time, due.bp_invoice_due_time, due.client_invoice_due_time,
      ),
      env.DB.prepare(
        `INSERT OR IGNORE INTO followups (deal_id, month, side, owner_id, contact_person, contact_due, record_due) VALUES (?,?,?,?,?,?,?)`,
      ).bind(d.id, month, "client", d.sales_owner_id, d.client_contact, dayOf(month, n("due_contact", 20)), dayOf(month, n("due_record", 25))),
      env.DB.prepare(
        `INSERT OR IGNORE INTO followups (deal_id, month, side, owner_id, contact_person, contact_due, record_due) VALUES (?,?,?,?,?,?,?)`,
      ).bind(d.id, month, "resource", d.resource_owner_id, d.resource_contact ?? d.engineer_contact, dayOf(month, n("due_contact", 20)), dayOf(month, n("due_record", 25))),
    );
  }
  for (let i = 0; i < stmts.length; i += 90) await env.DB.batch(stmts.slice(i, i + 90));
  return deals.length;
}

export interface MonthlyRow {
  id: number; deal_id: number; month: string; work_hours: number | null;
  sales_amount: number | null; cost_amount: number | null; extra_cost: number; support_fee: number | null;
  incentive_pay_month: string | null;
  report_received_at: string | null; report_received_due: string | null; report_received_due_time: string | null;
  report_sent_at: string | null; report_sent_due: string | null; report_sent_due_time: string | null;
  bp_invoice_received_at: string | null; bp_invoice_due: string | null; bp_invoice_due_time: string | null;
  client_invoice_sent_at: string | null; client_invoice_due: string | null; client_invoice_due_time: string | null;
  invoice_id: number | null; confirmed: number; notes: string | null;
  // deal 側
  project_name: string; code: string | null; status: string;
  client_company_id: number | null; client_name: string | null; client_contact: string | null;
  engineer_id: number | null; engineer_name: string | null; bp_name: string | null; resource_contact: string | null;
  sales_owner_id: number | null; resource_owner_id: number | null;
  sales_incentive_owner_id: number | null; resource_incentive_owner_id: number | null;
  sales_owner_name: string | null; resource_owner_name: string | null;
  price: number; cost: number; deal_support_fee: number; support_fee_payee: string | null; support_fee_pay_day: string | null;
  sales_incentive_rate: number; resource_incentive_rate: number; // 実効の率（案件の上書き → 個人 → 既定）
  support_fee_pay_offset: number; support_fee_pay_dom: number;
  c_settle_lower: number | null; c_settle_upper: number | null; c_under_rate: number | null; c_over_rate: number | null; c_settle_unit: number | null; c_settle_fixed: number;
  r_settle_lower: number | null; r_settle_upper: number | null; r_under_rate: number | null; r_over_rate: number | null; r_settle_unit: number | null; r_settle_fixed: number;
  submit_rules: string | null; other_conditions: string | null;
  report_send_required: number; co_owner: string | null;
  client_pay_month_offset: number; client_pay_day: number; resource_pay_month_offset: number; resource_pay_day: number;
}

export interface MonthlyComputed extends MonthlyRow {
  calc_sales: number; calc_cost: number; calc_support_fee: number;
  profit: ProfitResult;
  open_tasks: string[];  // 未対応の作業
}

export const MONTHLY_SELECT = `
  SELECT m.*, d.project_name, d.code, d.status, d.client_company_id, c.name AS client_name, d.client_contact,
    d.engineer_id, e.name AS engineer_name, bp.name AS bp_name, COALESCE(d.resource_contact, e.contact_name) AS resource_contact,
    d.sales_owner_id, d.resource_owner_id, d.sales_incentive_owner_id, d.resource_incentive_owner_id, d.created_by AS deal_created_by,
    su.name AS sales_owner_name, ru.name AS resource_owner_name,
    d.price, d.cost, d.support_fee AS deal_support_fee, d.support_fee_payee, d.support_fee_pay_day,
    COALESCE(d.sales_incentive_rate_override, siu.incentive_sales_rate,
      (SELECT CAST(value AS REAL) FROM settings WHERE key = 'default_sales_incentive_rate'), 0) AS sales_incentive_rate,
    COALESCE(d.resource_incentive_rate_override, riu.incentive_resource_rate,
      (SELECT CAST(value AS REAL) FROM settings WHERE key = 'default_resource_incentive_rate'), 0) AS resource_incentive_rate,
    d.support_fee_pay_offset, d.support_fee_pay_dom,
    d.c_settle_lower, d.c_settle_upper, d.c_under_rate, d.c_over_rate, d.c_settle_unit, d.c_settle_fixed,
    d.r_settle_lower, d.r_settle_upper, d.r_under_rate, d.r_over_rate, d.r_settle_unit, d.r_settle_fixed,
    d.submit_rules, d.other_conditions,
    1 AS report_send_required, d.co_owner,
    d.client_pay_month_offset, d.client_pay_day, d.resource_pay_month_offset, d.resource_pay_day
  FROM monthly m
  JOIN deals d ON d.id = m.deal_id
  LEFT JOIN companies c ON c.id = d.client_company_id
  LEFT JOIN engineers e ON e.id = d.engineer_id
  LEFT JOIN companies bp ON bp.id = e.company_id
  LEFT JOIN users su ON su.id = d.sales_owner_id
  LEFT JOIN users ru ON ru.id = d.resource_owner_id
  LEFT JOIN users siu ON siu.id = COALESCE(d.sales_incentive_owner_id, d.sales_owner_id)
  LEFT JOIN users riu ON riu.id = COALESCE(d.resource_incentive_owner_id, d.resource_owner_id)`;

export function computeMonthly(r: MonthlyRow): MonthlyComputed {
  const sales = r.sales_amount ?? settle(salesTerms(r), r.work_hours);
  const cost = r.cost_amount ?? settle(costTerms(r), r.work_hours);
  const fee = r.support_fee ?? r.deal_support_fee ?? 0;
  const profit = calcProfit({
    sales, cost, supportFee: fee, extraCost: r.extra_cost || 0,
    salesOwnerId: r.sales_owner_id, resourceOwnerId: r.resource_owner_id,
    salesRate: r.sales_incentive_rate, resourceRate: r.resource_incentive_rate,
    salesIncentiveOwnerId: r.sales_incentive_owner_id, resourceIncentiveOwnerId: r.resource_incentive_owner_id,
  });
  const open: string[] = [];
  if (r.work_hours == null) open.push("稼働時間");
  if (!r.report_received_at) open.push("作業報告書受領");
  if (r.report_send_required && !r.report_sent_at) open.push("作業報告書送付");
  if (r.bp_name && !r.bp_invoice_received_at) open.push("BP請求書受領");
  if (!r.client_invoice_sent_at) open.push("請求書送付");
  return { ...r, calc_sales: sales, calc_cost: cost, calc_support_fee: fee, profit, open_tasks: open };
}

/** user を null にすると全員分（月次・経理の画面は誰でも全案件を見られる） */
export async function loadMonthly(env: Env, user: SessionUser | null, month: string, extraWhere = "", ...extra: unknown[]) {
  const scope = user ? dealScope(user) : { sql: "1=1", params: [] as unknown[] };
  const rows = await all<MonthlyRow>(
    env.DB,
    `${MONTHLY_SELECT} WHERE m.month = ? AND ${scope.sql} ${extraWhere} ORDER BY c.name, d.project_name, e.name`,
    month, ...scope.params, ...extra,
  );
  return rows.map(computeMonthly);
}

/** 担当ごとの配分粗利・インセン（月次行の配列から集計） */
export function aggregateByOwner(rows: MonthlyComputed[]) {
  const map = new Map<string, { userId: number | null; profit: number; incentive: number; salesProfit: number; resourceProfit: number; salesIncentive: number; resourceIncentive: number; deals: number }>();
  const get = (id: number | null) => {
    const k = String(id ?? "none");
    if (!map.has(k)) map.set(k, { userId: id, profit: 0, incentive: 0, salesProfit: 0, resourceProfit: 0, salesIncentive: 0, resourceIncentive: 0, deals: 0 });
    return map.get(k)!;
  };
  let grossTotal = 0, allocated = 0;
  for (const r of rows) {
    grossTotal += r.profit.grossProfit;
    const touched = new Set<string>();
    for (const o of r.profit.byOwner) {
      const p = get(o.ownerId);
      p.profit += o.profit;
      allocated += o.profit;
      if (o.side === "sales") p.salesProfit += o.profit; else p.resourceProfit += o.profit;
      touched.add(String(o.ownerId ?? "none"));
      const q = get(o.incentiveOwnerId);
      q.incentive += o.incentive;
      if (o.side === "sales") q.salesIncentive += o.incentive; else q.resourceIncentive += o.incentive;
    }
    for (const k of touched) map.get(k)!.deals++;
  }
  return { owners: [...map.values()], grossTotal, allocated, consistent: grossTotal === allocated };
}

/** インセン関連の値を外す（インセンティブ画面以外の API で返さないため） */
export function stripIncentive<T extends Record<string, any>>(row: T): T {
  const r: any = { ...row };
  for (const k of ["sales_incentive_owner_id", "resource_incentive_owner_id", "sales_incentive_rate", "resource_incentive_rate",
    "sales_incentive_rate_override", "resource_incentive_rate_override", "incentive_pay_lag", "incentive_pay_month"]) delete r[k];
  if (r.profit) {
    r.profit = { grossProfit: r.profit.grossProfit, salesSideProfit: r.profit.salesSideProfit, resourceSideProfit: r.profit.resourceSideProfit,
      byOwner: r.profit.byOwner.map((o: any) => ({ ownerId: o.ownerId, side: o.side, profit: o.profit })) };
  }
  return r;
}
