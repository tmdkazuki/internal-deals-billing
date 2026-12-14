// 請求書の HTML（画面の印刷・PDF 保存とメール本文で共通）
export interface InvoiceView {
  number: string; issue_date: string; due_date: string; subject: string | null; month: string;
  subtotal: number; tax: number; total: number; notes: string | null; status: string;
  company: { name: string; billing_to: string | null; address: string | null };
  items: { description: string; quantity: number; unit: string; unit_price: number; amount: number }[];
  issuer: { company_name: string; company_address: string; company_tel: string; registration_no: string; bank_info: string };
  taxRate: number;
}

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);
const yen = (n: number) => "¥" + Math.round(n || 0).toLocaleString("ja-JP");
const jpDate = (d: string) => (d ? `${d.slice(0, 4)}年${Number(d.slice(5, 7))}月${Number(d.slice(8, 10))}日` : "");
const br = (s: string) => esc(s).replace(/\n/g, "<br>");

export function invoiceHtml(v: InvoiceView): string {
  const rows = v.items.map((it) => `
    <tr><td>${esc(it.description)}</td><td class="r">${esc(it.quantity)}</td><td>${esc(it.unit)}</td>
    <td class="r">${yen(it.unit_price)}</td><td class="r">${yen(it.amount)}</td></tr>`).join("");
  return `
<div class="inv" style="font-family:'Hiragino Sans','Noto Sans JP',sans-serif;color:#111;max-width:760px;margin:0 auto;padding:32px;background:#fff;font-size:13px;line-height:1.6">
  <style>
    .inv table{border-collapse:collapse;width:100%} .inv th,.inv td{border:1px solid #bbb;padding:6px 8px}
    .inv th{background:#f1f3f5;font-weight:600;text-align:left} .inv .r{text-align:right}
  </style>
  <h1 style="text-align:center;letter-spacing:.5em;font-size:24px;margin:0 0 24px">請求書</h1>
  <div style="display:flex;justify-content:space-between;gap:24px">
    <div style="flex:1">
      <div style="font-size:17px;border-bottom:1px solid #111;padding-bottom:4px;margin-bottom:8px">${esc(v.company.billing_to || v.company.name)} 御中</div>
      ${v.company.address ? `<div>${br(v.company.address)}</div>` : ""}
      <p style="margin-top:16px">下記のとおりご請求申し上げます。</p>
      <table style="margin-top:8px"><tr><th style="width:110px">件名</th><td>${esc(v.subject || `${v.month.replace("-", "年")}月分 業務委託料`)}</td></tr>
        <tr><th>ご請求金額</th><td style="font-size:20px;font-weight:700">${yen(v.total)}（税込）</td></tr>
        <tr><th>お支払期限</th><td>${jpDate(v.due_date)}</td></tr></table>
    </div>
    <div style="width:250px;text-align:right">
      <div>請求書番号：${esc(v.number)}</div>
      <div>発行日：${jpDate(v.issue_date)}</div>
      <div style="margin-top:12px;font-weight:600">${esc(v.issuer.company_name)}</div>
      <div>${br(v.issuer.company_address)}</div>
      ${v.issuer.company_tel ? `<div>TEL ${esc(v.issuer.company_tel)}</div>` : ""}
      ${v.issuer.registration_no ? `<div>登録番号：${esc(v.issuer.registration_no)}</div>` : ""}
    </div>
  </div>
  <table style="margin-top:24px">
    <thead><tr><th>品目</th><th class="r" style="width:60px">数量</th><th style="width:50px">単位</th><th class="r" style="width:110px">単価</th><th class="r" style="width:120px">金額</th></tr></thead>
    <tbody>${rows}</tbody>
    <tfoot>
      <tr><td colspan="4" class="r">小計（${Math.round(v.taxRate * 100)}%対象）</td><td class="r">${yen(v.subtotal)}</td></tr>
      <tr><td colspan="4" class="r">消費税（${Math.round(v.taxRate * 100)}%）</td><td class="r">${yen(v.tax)}</td></tr>
      <tr><td colspan="4" class="r" style="font-weight:700">合計</td><td class="r" style="font-weight:700">${yen(v.total)}</td></tr>
    </tfoot>
  </table>
  <div style="margin-top:20px"><div style="font-weight:600">お振込先</div><div>${br(v.issuer.bank_info || "（設定画面で振込先を登録してください）")}</div>
  <div style="color:#555">※振込手数料は貴社にてご負担をお願いいたします。</div></div>
  ${v.notes ? `<div style="margin-top:16px"><div style="font-weight:600">備考</div><div>${br(v.notes)}</div></div>` : ""}
</div>`;
}
