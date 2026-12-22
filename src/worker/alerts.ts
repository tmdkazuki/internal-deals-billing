// 期限アラート（毎日の Cron と画面の両方で使う）
import { DEAL_CONTRACT_COLUMNS } from "./contracts";
import { addMonths, currentMonthJST, daysBetween, todayJST, yen } from "../shared/calc";
import { all, getSettings } from "./db";
import type { Env, SessionUser } from "./env";
import { computeMonthly, dealScope, ensureMonth, MONTHLY_SELECT, type MonthlyRow } from "./monthly";
import { sendMail, sendSlack } from "./mail";

export type AlertLevel = "overdue" | "today" | "soon" | "info";
export interface Alert {
  level: AlertLevel;
  category: "経理" | "フォロー" | "契約" | "請求" | "データ";
  title: string;
  detail?: string;
  due?: string | null;
  dealId?: number | null;
  ownerIds: (number | null)[];
  link: string;
}

function levelOf(due: string | null | undefined, today: string, soonDays: number, dueTime?: string | null, nowTime?: string): AlertLevel | null {
  if (!due) return null;
  const d = daysBetween(today, due);
  if (d < 0) return "overdue";
  if (d === 0 && dueTime && nowTime && nowTime >= dueTime) return "overdue";
  if (d === 0) return "today";
  if (d <= soonDays) return "soon";
  return null;
}

/** user を渡すとその人が見える範囲だけ。省略で全件（Cron 用） */
export async function collectAlerts(env: Env, user?: SessionUser, now = new Date()): Promise<Alert[]> {
  const s = await getSettings(env);
  const today = todayJST(now);
  const nowTime = new Date(now.getTime() + 9 * 3600 * 1000).toISOString().slice(11, 16);
  const soon = Number(s.soon_days) || 3;
  const renewalDays = Number(s.renewal_alert_days) || 45;
  const billingUser = s.billing_user_id ? Number(s.billing_user_id) : null;
  const scope = user ? dealScope(user) : { sql: "1=1", params: [] as unknown[] };
  const out: Alert[] = [];
  const month = currentMonthJST(now);
  const months = [addMonths(month, -2), addMonths(month, -1), month];

  // ---- 経理（月次） ----
  const rows = await all<MonthlyRow>(
    env.DB,
    `${MONTHLY_SELECT} WHERE m.month IN (?,?,?) AND ${scope.sql}`,
    ...months, ...scope.params,
  );
  for (const r0 of rows) {
    const r = computeMonthly(r0);
    const name = `${r.project_name}／${r.engineer_name ?? "要員未設定"}（${r.month}）`;
    const link = `/monthly?month=${r.month}#m${r.id}`;
    const tasks: [string, string | null, string | null, string | null, boolean, (number | null)[]][] = [
      ["作業報告書の受領（要員側→弊社）", r.report_received_at, r.report_received_due, r.report_received_due_time, true, [r.resource_owner_id]],
      ["作業報告書の送付（弊社→案件側）", r.report_sent_at, r.report_sent_due, r.report_sent_due_time, !!r.report_send_required, [r.sales_owner_id]],
      ["BP請求書の受領（BP→経理）", r.bp_invoice_received_at, r.bp_invoice_due, r.bp_invoice_due_time, !!r.bp_name, [r.resource_owner_id, billingUser]],
      ["顧客への請求書発行・送付", r.client_invoice_sent_at, r.client_invoice_due, r.client_invoice_due_time, true, [billingUser ?? r.sales_owner_id]],
    ];
    for (const [label, done, due, dueTime, required, owners] of tasks) {
      if (!required || done) continue;
      const lv = levelOf(due, today, soon, dueTime, nowTime);
      if (lv) out.push({ level: lv, category: "経理", title: label, detail: name, due: dueTime ? `${due} ${dueTime}` : due, dealId: r.deal_id, ownerIds: owners, link });
    }
  }

  // ---- フォロー（案件側・要員側の連絡と記録） ----
  const fus = await all<any>(
    env.DB,
    `SELECT f.*, d.project_name, e.name AS engineer_name FROM followups f JOIN deals d ON d.id = f.deal_id
       LEFT JOIN engineers e ON e.id = d.engineer_id
      WHERE f.month IN (?,?,?) AND (f.contacted_at IS NULL OR f.recorded_at IS NULL) AND ${scope.sql}`,
    ...months, ...scope.params,
  );
  for (const f of fus) {
    const side = f.side === "client" ? "案件側" : "要員側";
    const name = `${f.project_name}／${f.engineer_name ?? ""}（${f.month}）`;
    const link = `/followups?month=${f.month}#f${f.id}`;
    if (!f.contacted_at) {
      const lv = levelOf(f.contact_due, today, soon);
      if (lv) out.push({ level: lv, category: "フォロー", title: `${side}フォロー連絡`, detail: name, due: f.contact_due, dealId: f.deal_id, ownerIds: [f.owner_id], link });
    }
    if (!f.recorded_at) {
      const lv = levelOf(f.record_due, today, soon);
      if (lv) out.push({ level: lv, category: "フォロー", title: `${side}フォロー記録`, detail: name, due: f.record_due, dealId: f.deal_id, ownerIds: [f.owner_id], link });
    }
  }

  // ---- 契約（更新・書類） ----
  const deals = await all<any>(
    env.DB,
    `SELECT d.*, e.name AS engineer_name, c.name AS client_name, bp.name AS bp_name, e.company_id AS bp_id, ${DEAL_CONTRACT_COLUMNS}
       FROM deals d LEFT JOIN engineers e ON e.id = d.engineer_id
       LEFT JOIN companies c ON c.id = d.client_company_id LEFT JOIN companies bp ON bp.id = e.company_id
      WHERE d.status != 'ended' AND ${scope.sql}`,
    ...scope.params,
  );
  const seenCompanies = new Set<number>();
  for (const d of deals) {
    const name = `${d.project_name}／${d.engineer_name ?? ""}`;
    const link = `/deals/${d.id}`;
    const owners = [d.sales_owner_id, d.resource_owner_id];
    const ends: [string, string | null][] = [
      ["案件側", d.client_contract_end],
      ["要員側", d.resource_contract_end],
    ];
    if (!["継続", "終了"].includes(d.renewal_status)) {
      for (const [side, end] of ends) {
        if (!end) continue;
        const left = daysBetween(today, end);
        if (left <= renewalDays) {
          out.push({ level: left < 0 ? "overdue" : left <= soon ? "soon" : "info", category: "契約", title: `${side}契約の終了が近い（更新対応：${d.renewal_status}）`, detail: name, due: end, dealId: d.id, ownerIds: owners, link });
        }
      }
    }
    // 注文書か個別契約書（案件側＝受注・要員側＝委託）。書類完了期限があればそれ、無ければ契約開始日で判定
    const orders: [string, boolean, string | null, (number | null)[]][] = [
      ["案件側（受注）", !d.client_order_doc, d.client_contract_start, [d.sales_owner_id]],
      ["要員側（委託）", !!d.resource_order_required && !d.resource_order_doc, d.resource_contract_start, [d.resource_owner_id]],
    ];
    for (const [side, lacking, start, who] of orders) {
      if (!lacking) continue;
      const due = d.contract_docs_due ?? start;
      const lv: AlertLevel = d.contract_docs_due ? (levelOf(due, today, soon) ?? "info")
        : d.status === "active" && (!start || start <= today) ? "overdue" : (levelOf(start, today, soon) ?? "info");
      out.push({ level: lv, category: "契約", title: `注文書・個別契約書がない：${side}`, detail: name, due: due ?? undefined, dealId: d.id, ownerIds: who, link });
    }
    // 取引先の基本契約書・秘密保持契約書（会社ごとに1回だけ）
    const companies: [number | null, string | null, number, number, number | null][] = [
      [d.client_company_id, d.client_name, d.client_has_basic, d.client_has_nda, d.client_nda_required],
      [d.bp_id, d.bp_name, d.bp_has_basic, d.bp_has_nda, d.bp_nda_required],
    ];
    for (const [cid, cname, basic, nda, ndaReq] of companies) {
      if (!cid || seenCompanies.has(cid)) continue;
      seenCompanies.add(cid);
      const lacks = [!basic && "基本契約書", ndaReq && !nda && "秘密保持契約書"].filter(Boolean);
      if (lacks.length) out.push({ level: "info", category: "契約", title: `取引先の${lacks.join("・")}が未締結`, detail: cname ?? "", dealId: d.id, ownerIds: owners, link: "/companies" });
    }
    if (!d.sales_owner_id || !d.resource_owner_id) {
      out.push({ level: "info", category: "データ", title: "自社担当が未割当", detail: name, dealId: d.id, ownerIds: owners, link });
    }
  }

  // ---- 重複候補（同じ要員で稼働中の案件が複数） ----
  const dups = await all<any>(
    env.DB,
    `SELECT d.engineer_id, e.name, COUNT(*) AS n, MIN(d.id) AS id FROM deals d JOIN engineers e ON e.id = d.engineer_id
      WHERE d.status = 'active' AND ${scope.sql} GROUP BY d.engineer_id HAVING n > 1`,
    ...scope.params,
  );
  for (const x of dups) {
    out.push({ level: "info", category: "データ", title: `重複候補：${x.name} が ${x.n} 件の稼働中案件に入っています`, ownerIds: [], link: `/deals?q=${encodeURIComponent(x.name)}` });
  }

  // ---- 請求（入金遅延）：マネージャー以上と Cron ----
  if (!user || user.role !== "member") {
    const inv = await all<any>(
      env.DB,
      `SELECT i.*, c.name AS company_name FROM invoices i JOIN companies c ON c.id = i.company_id
        WHERE i.status IN ('issued','sent') AND i.due_date <= ?`,
      today,
    );
    for (const i of inv) {
      out.push({ level: i.due_date < today ? "overdue" : "today", category: "請求", title: `入金確認：${i.number}（${yen(i.total)}）`, detail: i.company_name, due: i.due_date, ownerIds: [billingUser], link: `/invoices/${i.id}` });
    }
  }

  const rank: Record<AlertLevel, number> = { overdue: 0, today: 1, soon: 2, info: 3 };
  return out.sort((a, b) => rank[a.level] - rank[b.level] || String(a.due ?? "9").localeCompare(String(b.due ?? "9")));
}

const LV: Record<AlertLevel, string> = { overdue: "【期限超過】", today: "【本日期限】", soon: "【まもなく】", info: "【確認】" };

/** 毎日の Cron：当月（25日以降は翌月も）の行を作り、担当ごとにアラートをメール・Slack で送る */
/** 削除から30日を過ぎた案件をゴミ箱から消す（操作ログはそのまま残す） */
export async function purgeDeletedDeals(env: Env) {
  const old = await all<{ id: number; deal_id: number; project_name: string }>(env.DB, "SELECT id, deal_id, project_name FROM deleted_deals WHERE expires_at <= datetime('now')");
  for (const t of old) {
    await env.DB.batch([
      env.DB.prepare("INSERT INTO audit_logs (user_id, action, entity, entity_id, detail) VALUES (NULL, 'deal.purge', 'deals', ?, ?)").bind(t.deal_id, JSON.stringify({ project_name: t.project_name })),
      env.DB.prepare("DELETE FROM deleted_deals WHERE id = ?").bind(t.id),
    ]);
  }
  return old.length;
}

export async function runDaily(env: Env, now = new Date()) {
  const month = currentMonthJST(now);
  await ensureMonth(env, month);
  if (Number(todayJST(now).slice(8)) >= 25) await ensureMonth(env, addMonths(month, 1));

  await purgeDeletedDeals(env);
  const alerts = (await collectAlerts(env, undefined, now)).filter((a) => a.level !== "info");
  if (!alerts.length) return { alerts: 0 };
  const users = await all<{ id: number; email: string; name: string }>(env.DB, "SELECT id, email, name FROM users WHERE active = 1");
  const base = env.APP_URL || "";
  const line = (a: Alert) => `${LV[a.level]} ${a.due ?? ""} ${a.category}｜${a.title}｜${a.detail ?? ""}\n  ${base}${a.link}`;

  let mails = 0;
  for (const u of users) {
    const mine = alerts.filter((a) => a.ownerIds.includes(u.id));
    if (!mine.length) continue;
    const ok = await sendMail(env, {
      purpose: "alert",
      to: u.email,
      subject: `[${env.APP_NAME}] 期限アラート ${mine.length}件（${todayJST(now)}）`,
      text: `${u.name} さん\n\n担当分の期限アラートです。\n\n${mine.map(line).join("\n")}\n`,
    });
    if (ok) mails++;
  }
  const s = await getSettings(env);
  const unassigned = alerts.filter((a) => a.ownerIds.every((x) => x == null));
  if (s.alert_email) {
    await sendMail(env, {
      purpose: "alert",
      to: s.alert_email,
      subject: `[${env.APP_NAME}] 期限アラートまとめ ${alerts.length}件`,
      text: `全体の期限アラート（担当未割当 ${unassigned.length}件を含む）\n\n${alerts.map(line).join("\n")}\n`,
    });
  }
  const overdue = alerts.filter((a) => a.level === "overdue").length;
  await sendSlack(env, `:bell: ${env.APP_NAME} 期限アラート：期限超過 ${overdue}件 / 本日・まもなく ${alerts.length - overdue}件\n${base}/`);
  return { alerts: alerts.length, mails };
}
