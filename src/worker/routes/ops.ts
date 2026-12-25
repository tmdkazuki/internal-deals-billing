// 月次（経理）・フォロー・書類・請求書・ダッシュボード・集計
import { Hono } from "hono";
import { addMonths, atLeast, currentMonthJST, paymentDate, todayJST } from "../../shared/calc";
import { invoiceHtml, type InvoiceView } from "../../shared/invoiceHtml";
import { all, audit, first, getSettings, insert, pick, run, update } from "../db";
import { HttpError, type AppEnv, type Ctx } from "../env";
import { sendMail, sendMailDetailed } from "../mail";
import { aggregateByOwner, canEditRow, computeMonthly, dealScope, ensureMonth, loadMonthly, MONTHLY_SELECT, stripIncentive, type MonthlyRow } from "../monthly";
import { collectAlerts, runDaily } from "../alerts";
import { requireRole, } from "../auth";
import { assertDealAccess, assertTimes } from "./core";

const dueText = (d: string | null, t: string | null) => (d ? (t ? `${d} ${t}` : d) : "");

const r = new Hono<AppEnv>();
const idParam = (c: Ctx) => Number(c.req.param("id"));
const monthQ = (c: Ctx) => {
  const m = c.req.query("month") || currentMonthJST();
  if (!/^\d{4}-\d{2}$/.test(m)) throw new HttpError(400, "月の形式が不正です");
  return m;
};

// ---------------- 月次（経理） ----------------
r.post("/monthly/ensure", async (c) => {
  const { month } = await c.req.json<{ month: string }>();
  if (!/^\d{4}-\d{2}$/.test(month ?? "")) throw new HttpError(400, "月の形式が不正です");
  const n = await ensureMonth(c.env, month);
  await audit(c, "monthly.ensure", "monthly", null, { month, deals: n });
  return c.json({ deals: n });
});

r.get("/monthly", async (c) => {
  const month = monthQ(c);
  // 月次・経理は全員が全案件を見られる（入力できるのは can_edit の行だけ）
  const u = c.get("user");
  const rows = await loadMonthly(c.env, null, month);
  const agg = aggregateByOwner(rows);
  return c.json({ month, rows: rows.map((r) => ({ ...stripIncentive(r), can_edit: canEditRow(u, r) })), summary: { consistent: agg.consistent, grossTotal: agg.grossTotal, allocated: agg.allocated } });
});

const MONTHLY_FIELDS = [
  "work_hours", "sales_amount", "cost_amount", "extra_cost", "support_fee",
  "report_received_at", "report_received_due", "report_sent_at", "report_sent_due",
  "bp_invoice_received_at", "bp_invoice_due", "client_invoice_sent_at", "client_invoice_due", "confirmed", "notes",
  "report_received_due_time", "report_sent_due_time", "bp_invoice_due_time", "client_invoice_due_time",
] as const;
const FINANCE_FIELDS = ["sales_amount", "cost_amount", "extra_cost", "support_fee"];

r.patch("/monthly/:id", async (c) => {
  const m = await first<{ deal_id: number }>(c.env.DB, "SELECT deal_id FROM monthly WHERE id = ?", idParam(c));
  if (!m) throw new HttpError(404, "見つかりません");
  await assertDealAccess(c, m.deal_id);
  const data = pick(await c.req.json(), MONTHLY_FIELDS);
  if (!atLeast(c.get("user").role, "manager")) for (const k of FINANCE_FIELDS) delete data[k];
  if ("extra_cost" in data && data.extra_cost == null) data.extra_cost = 0;
  if ("confirmed" in data) data.confirmed = data.confirmed ? 1 : 0;
  assertTimes(data);
  await update(c.env.DB, "monthly", idParam(c), data);
  await audit(c, "monthly.update", "monthly", idParam(c), data);
  const row = await first<MonthlyRow>(c.env.DB, `${MONTHLY_SELECT} WHERE m.id = ?`, idParam(c));
  return c.json({ ...stripIncentive(computeMonthly(row!)), can_edit: true });
});

/** 元表に近い1行1案件の CSV（Excel で開ける BOM 付き） */
r.get("/monthly/export", async (c) => {
  const month = monthQ(c);
  const rows = await loadMonthly(c.env, c.get("user"), month);
  const head = ["対象月", "管理ID", "案件会社", "案件担当者", "案件名", "要員所属", "要員担当者", "要員名", "案件担当（自社）", "要員担当（自社）",
    "稼働時間", "売上", "要員原価", "支援費金額", "支援費支払先", "支払日", "追加原価", "全体の粗利", "案件側粗利", "要員側粗利",
    "作業報告書受領", "受領期限", "作業報告書送付", "送付期限", "BP請求書受領", "受領期限", "請求書送付", "送付期限", "未対応数", "残作業"];
  const lines = [head];
  for (const x of rows) {
    lines.push([x.month, x.code ?? "", x.client_name ?? "", x.client_contact ?? "", x.project_name, x.bp_name ?? "自社", x.resource_contact ?? "", x.engineer_name ?? "",
      x.sales_owner_name ?? "", x.resource_owner_name ?? "",
      x.work_hours ?? "", x.calc_sales, x.calc_cost, x.calc_support_fee, x.support_fee_payee ?? "", x.calc_support_fee ? paymentDate(x.month, x.support_fee_pay_offset, x.support_fee_pay_dom) : "", x.extra_cost,
      x.profit.grossProfit, x.profit.salesSideProfit, x.profit.resourceSideProfit,
      x.report_received_at ?? "", dueText(x.report_received_due, x.report_received_due_time), x.report_sent_at ?? (x.report_send_required ? "" : "不要"), dueText(x.report_sent_due, x.report_sent_due_time),
      x.bp_invoice_received_at ?? "", dueText(x.bp_invoice_due, x.bp_invoice_due_time), x.client_invoice_sent_at ?? "", dueText(x.client_invoice_due, x.client_invoice_due_time),
      x.open_tasks.length, x.open_tasks.join("・")].map(String));
  }
  const csv = "﻿" + lines.map((l) => l.map((v) => `"${v.replace(/"/g, '""')}"`).join(",")).join("\r\n");
  return new Response(csv, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="ses-${month}.csv"` } });
});

// ---------------- フォロー（ヒアリング記録） ----------------
r.get("/followups", async (c) => {
  const month = monthQ(c);
  const scope = dealScope(c.get("user"));
  const rows = await all(c.env.DB,
    `SELECT f.*, d.project_name, d.code, c.name AS client_name, e.name AS engineer_name, bp.name AS bp_name, u.name AS owner_name
       FROM followups f JOIN deals d ON d.id = f.deal_id
       LEFT JOIN companies c ON c.id = d.client_company_id LEFT JOIN engineers e ON e.id = d.engineer_id
       LEFT JOIN companies bp ON bp.id = e.company_id LEFT JOIN users u ON u.id = f.owner_id
      WHERE f.month = ? AND ${scope.sql} ORDER BY c.name, d.project_name, f.side`, month, ...scope.params);
  return c.json({ month, rows });
});
const FOLLOW_FIELDS = ["owner_id", "contact_person", "contact_due", "contacted_at", "record_due", "recorded_at", "duties", "headcount_plan",
  "commercial_flow", "phase", "market_price", "budget_kpi", "impression", "notes"] as const;
r.patch("/followups/:id", async (c) => {
  const f = await first<{ deal_id: number }>(c.env.DB, "SELECT deal_id FROM followups WHERE id = ?", idParam(c));
  if (!f) throw new HttpError(404, "見つかりません");
  await assertDealAccess(c, f.deal_id);
  const data = pick(await c.req.json(), FOLLOW_FIELDS);
  await update(c.env.DB, "followups", idParam(c), data);
  return c.json({ ok: true });
});
/** 前月のフォロー内容を引き継ぐ（担当業務・商流などは月ごとに大きく変わらないため） */
r.post("/followups/:id/copy-prev", async (c) => {
  const f = await first<any>(c.env.DB, "SELECT * FROM followups WHERE id = ?", idParam(c));
  if (!f) throw new HttpError(404, "見つかりません");
  await assertDealAccess(c, f.deal_id);
  const prev = await first<any>(c.env.DB, "SELECT * FROM followups WHERE deal_id = ? AND side = ? AND month < ? ORDER BY month DESC LIMIT 1", f.deal_id, f.side, f.month);
  if (!prev) throw new HttpError(404, "前月の記録がありません");
  const data: Record<string, unknown> = {};
  for (const k of ["duties", "headcount_plan", "commercial_flow", "phase", "market_price", "budget_kpi"]) if (!f[k]) data[k] = prev[k];
  await update(c.env.DB, "followups", f.id, data);
  return c.json({ ok: true });
});

// ---------------- 契約書類（R2） ----------------
r.get("/documents", async (c) => {
  const where: string[] = []; const params: unknown[] = [];
  for (const k of ["deal_id", "company_id"]) {
    const v = c.req.query(k);
    if (v) { where.push(`x.${k} = ?`); params.push(Number(v)); }
  }
  if (c.get("user").role === "member") {
    const s = dealScope(c.get("user"));
    where.push(`(x.deal_id IS NULL OR x.deal_id IN (SELECT d.id FROM deals d WHERE ${s.sql}))`); params.push(...s.params);
  }
  return c.json(await all(c.env.DB,
    `SELECT x.id, x.doc_type, x.side, x.company_id, x.deal_id, x.status, x.signed_date, x.valid_from, x.valid_to, x.filename, x.size, x.notes, x.created_at, x.sent_at, x.sent_to,
        c.name AS company_name, d.project_name, u.name AS uploaded_by_name
       FROM documents x LEFT JOIN companies c ON c.id = x.company_id LEFT JOIN deals d ON d.id = x.deal_id LEFT JOIN users u ON u.id = x.uploaded_by
      ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY x.created_at DESC LIMIT 500`, ...params));
});

r.post("/documents", async (c) => {
  const form = await c.req.formData();
  const file = form.get("file");
  const get = (k: string) => { const v = form.get(k); return typeof v === "string" && v !== "" ? v : null; };
  if (!get("doc_type")) throw new HttpError(400, "書類の種類を選んでください");
  const companyId = get("company_id") ? Number(get("company_id")) : null;
  if (!companyId) throw new HttpError(400, "取引先を選んでください");
  if (!(await first(c.env.DB, "SELECT id FROM companies WHERE id = ?", companyId))) throw new HttpError(400, "取引先が見つかりません");
  const dealId = get("deal_id") ? Number(get("deal_id")) : null;
  let side = get("side");
  if (side && !["client", "resource"].includes(side)) throw new HttpError(400, "側が正しくありません");
  if (dealId) {
    const deal = await assertDealAccess(c, dealId);
    // 側が空なら、取引先が案件会社なら案件側、それ以外は要員側
    if (!side) side = deal.client_company_id === companyId ? "client" : "resource";
  }
  let r2: Record<string, unknown> = {};
  if (file && typeof file !== "string") {
    if (file.size > 20 * 1024 * 1024) throw new HttpError(400, "ファイルは20MBまでです");
    const key = `docs/${crypto.randomUUID()}/${file.name}`;
    await c.env.FILES.put(key, file.stream(), { httpMetadata: { contentType: file.type || "application/octet-stream" } });
    r2 = { r2_key: key, filename: file.name, content_type: file.type, size: file.size };
  }
  const id = await insert(c.env.DB, "documents", {
    doc_type: get("doc_type"), side, company_id: companyId, deal_id: dealId,
    status: get("status") ?? "締結済", signed_date: get("signed_date"), valid_from: get("valid_from"), valid_to: get("valid_to"),
    notes: get("notes"), uploaded_by: c.get("user").id, ...r2,
  });
  // 注文書の受領・送付日を案件にも反映
  if (dealId && get("doc_type") === "注文書") {
    const col = side === "resource" ? "resource_order_sent_at" : "client_order_received_at";
    await run(c.env.DB, `UPDATE deals SET ${col} = COALESCE(${col}, ?) WHERE id = ?`, get("signed_date") ?? todayJST(), dealId);
  }
  await audit(c, "document.upload", "documents", id);
  return c.json({ id });
});

r.get("/documents/:id/file", async (c) => {
  const d = await first<any>(c.env.DB, "SELECT * FROM documents WHERE id = ?", idParam(c));
  if (!d?.r2_key) throw new HttpError(404, "ファイルがありません");
  const obj = await c.env.FILES.get(d.r2_key);
  if (!obj) throw new HttpError(404, "ファイルがありません");
  await audit(c, "document.download", "documents", d.id);
  return new Response(obj.body, {
    headers: {
      "Content-Type": d.content_type || "application/octet-stream",
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(d.filename)}`,
      "Cache-Control": "private, no-store",
    },
  });
});

/** 書類をメールで送ってよいか：案件の書類は担当者とマネージャー以上、取引先だけの書類はマネージャー以上 */
async function loadDocForSend(c: Ctx, id: number) {
  const d = await first<any>(c.env.DB, "SELECT * FROM documents WHERE id = ?", id);
  if (!d) throw new HttpError(404, "書類が見つかりません");
  if (d.deal_id) await assertDealAccess(c, d.deal_id);
  else if (!atLeast(c.get("user").role, "manager")) throw new HttpError(403, "取引先の書類を送れるのはマネージャー以上です");
  return d;
}

/** 書類の送付メールの下書き（宛先・件名・本文の初期値） */
r.get("/documents/:id/mail-draft", async (c) => {
  const d = await loadDocForSend(c, idParam(c));
  const s = await getSettings(c.env);
  // 宛先：要員側なら要員会社（BP）、案件側なら案件会社。書類に取引先があればそれを優先
  const deal = d.deal_id ? await first<any>(c.env.DB,
    `SELECT d.project_name, d.client_contact, d.resource_contact, d.client_company_id, e.company_id AS bp_id, e.name AS engineer_name
       FROM deals d LEFT JOIN engineers e ON e.id = d.engineer_id WHERE d.id = ?`, d.deal_id) : null;
  const companyId = d.company_id ?? (d.side === "resource" ? deal?.bp_id : deal?.client_company_id) ?? null;
  const co = companyId ? await first<any>(c.env.DB, "SELECT name, contact_name, contact_email FROM companies WHERE id = ?", companyId) : null;
  const person = (d.side === "resource" ? deal?.resource_contact : deal?.client_contact) || co?.contact_name || "ご担当者";
  const what = `${d.doc_type}${deal ? `（${deal.project_name}${d.side === "resource" && deal.engineer_name ? `／${deal.engineer_name}` : ""}）` : ""}`;
  return c.json({
    to: co?.contact_email ?? "",
    subject: `【${d.doc_type}送付】${deal?.project_name ?? co?.name ?? ""}　${s.company_name || ""}`.trim(),
    message: `${co?.name ?? ""} ${person} 様\n\nいつもお世話になっております。${s.company_name || ""}です。\n${what}をお送りいたします。\n添付ファイルをご確認のうえ、ご不明点があればご連絡ください。\n\nよろしくお願いいたします。`,
    filename: d.filename, hasFile: !!d.r2_key, sentAt: d.sent_at, sentTo: d.sent_to,
  });
});

/** 書類を添付してメールで送る（送信元・返信先は「契約書類」用の設定） */
r.post("/documents/:id/send", async (c) => {
  const id = idParam(c);
  const d = await loadDocForSend(c, id);
  const b = await c.req.json<{ to?: string; cc?: string; subject?: string; message?: string; markOnly?: boolean }>();
  const to = (b.to ?? "").trim();
  let mailed = false;
  if (!b.markOnly) {
    if (!to) throw new HttpError(400, "宛先メールアドレスを入力してください");
    if (!d.r2_key) throw new HttpError(400, "この書類にはファイルがありません");
    const obj = await c.env.FILES.get(d.r2_key);
    if (!obj) throw new HttpError(404, "ファイルがありません");
    const bytes = new Uint8Array(await obj.arrayBuffer());
    let bin = "";
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    const message = (b.message ?? "").trim();
    const sent = await sendMailDetailed(c.env, {
      purpose: "contract",
      to: to.split(/[,\s]+/).filter(Boolean),
      cc: b.cc ? b.cc.split(/[,\s]+/).filter(Boolean) : undefined,
      subject: (b.subject ?? "").trim() || `【${d.doc_type}送付】`,
      text: message,
      html: `<p>${message.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/\n/g, "<br>")}</p>`,
      attachments: [{ filename: d.filename || "document", content: btoa(bin) }],
    });
    mailed = sent.ok;
    if (!mailed) throw new HttpError(502, `メールを送れませんでした（${sent.error ?? "設定を確認してください"}）`);
  }
  await run(c.env.DB, "UPDATE documents SET sent_at = datetime('now'), sent_to = ?, status = CASE WHEN status = '未着手' THEN '送付済' ELSE status END WHERE id = ?",
    b.markOnly ? "（手動送付）" : to, id);
  await audit(c, "document.send", "documents", id, { to: b.markOnly ? null : to, mailed, doc_type: d.doc_type, filename: d.filename });
  return c.json({ ok: true, mailed });
});

/** 書類の状態・側・日付などを直す（案件の書類は担当者とマネージャー以上） */
r.patch("/documents/:id", async (c) => {
  const d = await first<any>(c.env.DB, "SELECT id, deal_id FROM documents WHERE id = ?", idParam(c));
  if (!d) throw new HttpError(404, "見つかりません");
  if (d.deal_id) await assertDealAccess(c, d.deal_id);
  const data = pick(await c.req.json(), ["status", "side", "signed_date", "valid_from", "valid_to", "notes"]);
  if ("status" in data && !["未着手", "送付済", "締結済", "失効"].includes(String(data.status))) throw new HttpError(400, "状態が正しくありません");
  if ("side" in data && data.side != null && !["client", "resource"].includes(String(data.side))) throw new HttpError(400, "側が正しくありません");
  await update(c.env.DB, "documents", d.id, data, false);
  await audit(c, "document.update", "documents", d.id, data);
  return c.json({ ok: true });
});

r.delete("/documents/:id", requireRole("manager"), async (c) => {
  const d = await first<any>(c.env.DB, "SELECT r2_key FROM documents WHERE id = ?", idParam(c));
  if (d?.r2_key) await c.env.FILES.delete(d.r2_key);
  await run(c.env.DB, "DELETE FROM documents WHERE id = ?", idParam(c));
  await audit(c, "document.delete", "documents", idParam(c));
  return c.json({ ok: true });
});

// ---------------- 請求書（マネージャー以上） ----------------
const inv = new Hono<AppEnv>();
inv.use("*", requireRole("manager"));

inv.get("/", async (c) => c.json(await all(c.env.DB,
  `SELECT i.*, c.name AS company_name, u.name AS issued_by_name FROM invoices i JOIN companies c ON c.id = i.company_id
     LEFT JOIN users u ON u.id = i.issued_by ORDER BY i.month DESC, i.id DESC LIMIT 500`)));

/** 対象月で、まだ請求書に載っていない月次行を取引先ごとにまとめる */
inv.get("/candidates", async (c) => {
  const month = monthQ(c);
  const rows = (await all<MonthlyRow>(c.env.DB, `${MONTHLY_SELECT} WHERE m.month = ? AND m.invoice_id IS NULL AND d.client_company_id IS NOT NULL`, month)).map(computeMonthly);
  const by = new Map<number, { company_id: number; company_name: string; count: number; subtotal: number; unconfirmed: number }>();
  for (const x of rows) {
    const k = x.client_company_id!;
    if (!by.has(k)) by.set(k, { company_id: k, company_name: x.client_name ?? "", count: 0, subtotal: 0, unconfirmed: 0 });
    const g = by.get(k)!; g.count++; g.subtotal += x.calc_sales; if (!x.confirmed || x.work_hours == null) g.unconfirmed++;
  }
  return c.json([...by.values()]);
});

async function nextNumber(c: Ctx, month: string, prefix: string) {
  const ym = month.replace("-", "");
  const last = await first<{ number: string }>(c.env.DB, "SELECT number FROM invoices WHERE number LIKE ? ORDER BY number DESC LIMIT 1", `${prefix}-${ym}-%`);
  const seq = last ? Number(last.number.split("-").pop()) + 1 : 1;
  return `${prefix}-${ym}-${String(seq).padStart(3, "0")}`;
}

async function recalc(c: Ctx, id: number) {
  const s = await getSettings(c.env);
  const rate = Number(s.tax_rate || "0.1");
  const sub = await first<{ s: number }>(c.env.DB, "SELECT COALESCE(SUM(amount),0) AS s FROM invoice_items WHERE invoice_id = ?", id);
  const subtotal = sub?.s ?? 0;
  const tax = Math.floor(subtotal * rate);
  await run(c.env.DB, "UPDATE invoices SET subtotal = ?, tax = ?, total = ? WHERE id = ?", subtotal, tax, subtotal + tax, id);
}

inv.post("/", async (c) => {
  const b = await c.req.json<{ company_id: number; month: string; issue_date?: string }>();
  if (!b.company_id || !/^\d{4}-\d{2}$/.test(b.month ?? "")) throw new HttpError(400, "取引先と対象月を指定してください");
  const s = await getSettings(c.env);
  const rows = (await all<MonthlyRow>(c.env.DB, `${MONTHLY_SELECT} WHERE m.month = ? AND m.invoice_id IS NULL AND d.client_company_id = ? ORDER BY d.project_name`, b.month, b.company_id)).map(computeMonthly);
  const first0 = rows[0];
  const due = first0 ? paymentDate(b.month, first0.client_pay_month_offset, first0.client_pay_day) : paymentDate(b.month, 1, 31);
  const issue = b.issue_date || todayJST();
  const id = await insert(c.env.DB, "invoices", {
    number: await nextNumber(c, b.month, s.invoice_prefix || "INV"), company_id: b.company_id, month: b.month,
    issue_date: issue, due_date: due, subject: `${b.month.replace("-", "年")}月分 SES業務委託料`, created_by: c.get("user").id,
  });
  let sort = 0;
  const stmts: D1PreparedStatement[] = [];
  for (const x of rows) {
    const hrs = x.work_hours != null ? `（稼働 ${x.work_hours}h）` : "";
    stmts.push(c.env.DB.prepare("INSERT INTO invoice_items (invoice_id, deal_id, monthly_id, description, quantity, unit, unit_price, amount, sort) VALUES (?,?,?,?,?,?,?,?,?)")
      .bind(id, x.deal_id, x.id, `${x.project_name} ${x.engineer_name ?? ""} ${b.month.replace("-", "年")}月分${hrs}`, 1, "式", x.calc_sales, x.calc_sales, sort++));
    stmts.push(c.env.DB.prepare("UPDATE monthly SET invoice_id = ? WHERE id = ?").bind(id, x.id));
  }
  if (stmts.length) await c.env.DB.batch(stmts);
  await recalc(c, id);
  await audit(c, "invoice.create", "invoices", id);
  return c.json({ id });
});

async function loadInvoice(c: Ctx, id: number) {
  const i = await first<any>(c.env.DB, "SELECT * FROM invoices WHERE id = ?", id);
  if (!i) throw new HttpError(404, "見つかりません");
  const company = await first<any>(c.env.DB, "SELECT * FROM companies WHERE id = ?", i.company_id);
  const items = await all<any>(c.env.DB, "SELECT * FROM invoice_items WHERE invoice_id = ? ORDER BY sort, id", id);
  const s = await getSettings(c.env);
  const view: InvoiceView = {
    ...i, company, items, taxRate: Number(s.tax_rate || "0.1"),
    issuer: { company_name: s.company_name, company_address: s.company_address, company_tel: s.company_tel, registration_no: s.registration_no, bank_info: s.bank_info },
  };
  return { invoice: i, company, items, view };
}

inv.get("/:id", async (c) => {
  const x = await loadInvoice(c, idParam(c));
  return c.json({ ...x, html: invoiceHtml(x.view) });
});

inv.put("/:id", async (c) => {
  const id = idParam(c);
  const { invoice } = await loadInvoice(c, id);
  if (invoice.status !== "draft") throw new HttpError(400, "発行済みの請求書は編集できません（取消して作り直してください）");
  const b = await c.req.json<any>();
  await update(c.env.DB, "invoices", id, pick(b, ["issue_date", "due_date", "subject", "notes"]), false);
  if (Array.isArray(b.items)) {
    const stmts = [c.env.DB.prepare("DELETE FROM invoice_items WHERE invoice_id = ?").bind(id)];
    b.items.forEach((it: any, i: number) => {
      const q = Number(it.quantity) || 0, p = Math.round(Number(it.unit_price) || 0);
      stmts.push(c.env.DB.prepare("INSERT INTO invoice_items (invoice_id, deal_id, monthly_id, description, quantity, unit, unit_price, amount, sort) VALUES (?,?,?,?,?,?,?,?,?)")
        .bind(id, it.deal_id ?? null, it.monthly_id ?? null, String(it.description ?? ""), q, String(it.unit || "式"), p, Math.round(q * p), i));
    });
    // 明細から外した月次行は未請求に戻す
    stmts.push(c.env.DB.prepare("UPDATE monthly SET invoice_id = NULL WHERE invoice_id = ? AND id NOT IN (SELECT monthly_id FROM invoice_items WHERE invoice_id = ? AND monthly_id IS NOT NULL)").bind(id, id));
    await c.env.DB.batch(stmts);
  }
  await recalc(c, id);
  await audit(c, "invoice.update", "invoices", id);
  return c.json({ ok: true });
});

inv.post("/:id/issue", async (c) => {
  const id = idParam(c);
  const { invoice, items } = await loadInvoice(c, id);
  if (invoice.status !== "draft") throw new HttpError(400, "下書きのみ発行できます");
  if (!items.length) throw new HttpError(400, "明細がありません");
  await run(c.env.DB, "UPDATE invoices SET status = 'issued', issued_at = datetime('now'), issued_by = ? WHERE id = ?", c.get("user").id, id);
  await audit(c, "invoice.issue", "invoices", id);
  return c.json({ ok: true });
});

inv.post("/:id/send", async (c) => {
  const id = idParam(c);
  const { invoice, company, view } = await loadInvoice(c, id);
  if (!["issued", "sent"].includes(invoice.status)) throw new HttpError(400, "発行してから送付してください");
  const b = await c.req.json<{ to?: string; cc?: string; message?: string; markOnly?: boolean }>();
  const to = (b.to || company.billing_email || company.contact_email || "").trim();
  let mailed = false;
  if (!b.markOnly) {
    if (!to) throw new HttpError(400, "送付先メールアドレスがありません");
    const s = await getSettings(c.env);
    const msg = b.message || `${company.billing_to || company.name} 御中\n\nいつもお世話になっております。${s.company_name}です。\n${invoice.month.replace("-", "年")}月分のご請求書をお送りいたします。\nご確認のほどよろしくお願いいたします。`;
    const sent = await sendMailDetailed(c.env, {
      purpose: "invoice",
      to, cc: b.cc ? b.cc.split(/[,\s]+/).filter(Boolean) : undefined,
      subject: `【ご請求書】${invoice.number}（${invoice.month.replace("-", "年")}月分）${s.company_name}`,
      text: `${msg}\n\nご請求金額：¥${invoice.total.toLocaleString("ja-JP")}\nお支払期限：${invoice.due_date}`,
      html: `<p>${msg.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/\n/g, "<br>")}</p>${invoiceHtml(view)}`,
    });
    mailed = sent.ok;
    if (!mailed) throw new HttpError(502, `メールを送れませんでした（${sent.error ?? "設定を確認してください"}）。手動で送った場合は「送付済みにする」を使ってください`);
  }
  const today = todayJST();
  await run(c.env.DB, "UPDATE invoices SET status = 'sent', sent_at = datetime('now'), sent_to = ? WHERE id = ?", b.markOnly ? "（手動送付）" : to, id);
  await run(c.env.DB, "UPDATE monthly SET client_invoice_sent_at = COALESCE(client_invoice_sent_at, ?) WHERE invoice_id = ?", today, id);
  await audit(c, "invoice.send", "invoices", id, { to, mailed });
  return c.json({ ok: true, mailed });
});

inv.post("/:id/paid", async (c) => {
  const { paid_at } = await c.req.json<{ paid_at?: string }>();
  await run(c.env.DB, "UPDATE invoices SET status = 'paid', paid_at = ? WHERE id = ? AND status IN ('issued','sent')", paid_at || todayJST(), idParam(c));
  await audit(c, "invoice.paid", "invoices", idParam(c));
  return c.json({ ok: true });
});

inv.post("/:id/void", async (c) => {
  const id = idParam(c);
  await run(c.env.DB, "UPDATE invoices SET status = 'void' WHERE id = ?", id);
  await run(c.env.DB, "UPDATE monthly SET invoice_id = NULL, client_invoice_sent_at = NULL WHERE invoice_id = ?", id);
  await audit(c, "invoice.void", "invoices", id);
  return c.json({ ok: true });
});

inv.delete("/:id", async (c) => {
  const id = idParam(c);
  const { invoice } = await loadInvoice(c, id);
  if (invoice.status !== "draft") throw new HttpError(400, "下書きのみ削除できます（発行済みは取消してください）");
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE monthly SET invoice_id = NULL WHERE invoice_id = ?").bind(id),
    c.env.DB.prepare("DELETE FROM invoices WHERE id = ?").bind(id),
  ]);
  await audit(c, "invoice.delete", "invoices", id);
  return c.json({ ok: true });
});

r.route("/invoices", inv);

// ---------------- ダッシュボード・集計 ----------------
r.get("/alerts", async (c) => c.json(await collectAlerts(c.env, c.get("user"))));
/** 毎朝の自動処理（月次行の作成・アラート送信）を今すぐ実行 */
r.post("/alerts/run", requireRole("executive"), async (c) => {
  const res = await runDaily(c.env);
  await audit(c, "alerts.run", "alerts", null, res);
  return c.json(res);
});

r.get("/dashboard", async (c) => {
  const month = monthQ(c);
  const user = c.get("user");
  const rows = await loadMonthly(c.env, user, month);
  const totals = rows.reduce((t, x) => ({
    sales: t.sales + x.calc_sales, cost: t.cost + x.calc_cost, supportFee: t.supportFee + x.calc_support_fee + (x.extra_cost || 0),
    gross: t.gross + x.profit.grossProfit,
    openTasks: t.openTasks + x.open_tasks.length,
  }), { sales: 0, cost: 0, supportFee: 0, gross: 0, openTasks: 0 });
  // 直近6ヶ月の推移
  const trend = [];
  for (let i = 5; i >= 0; i--) {
    const m = addMonths(month, -i);
    const rs = i === 0 ? rows : await loadMonthly(c.env, user, m);
    trend.push({ month: m, sales: rs.reduce((a, x) => a + x.calc_sales, 0), gross: rs.reduce((a, x) => a + x.profit.grossProfit, 0), deals: rs.length });
  }
  const alerts = await collectAlerts(c.env, user);
  const users = await all<{ id: number; name: string }>(c.env.DB, "SELECT id, name FROM users");
  const agg = aggregateByOwner(rows);
  const openByOwner = new Map<string, number>();
  for (const a of alerts) if (a.level !== "info") for (const o of new Set(a.ownerIds)) openByOwner.set(String(o ?? "none"), (openByOwner.get(String(o ?? "none")) ?? 0) + 1);
  return c.json({
    month, rows: rows.length, totals, trend, alerts,
    owners: agg.owners.map((o) => ({ userId: o.userId, profit: o.profit, salesProfit: o.salesProfit, resourceProfit: o.resourceProfit, deals: o.deals, name: users.find((u) => u.id === o.userId)?.name ?? "担当未割当", openAlerts: openByOwner.get(String(o.userId ?? "none")) ?? 0 })),
    consistent: agg.consistent, grossTotal: agg.grossTotal, allocated: agg.allocated,
    unassignedOpen: openByOwner.get("none") ?? 0,
    missingMonth: rows.length === 0,
  });
});

export default r;
