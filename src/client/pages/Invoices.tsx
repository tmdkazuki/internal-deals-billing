import { useEffect, useState } from "react";
import { api } from "../api";
import { addMonths, currentMonthJST, yen } from "../../shared/calc";
import { attempt, Badge, INVOICE_STATUS, Link, Loading, Modal, Money, MonthPicker, Page, navigate, useApi } from "../ui";

const STATUS_KIND: Record<string, string> = { draft: "soon", issued: "info", sent: "active", paid: "done", void: "ended" };

export function InvoiceList() {
  const [month, setMonth] = useState(addMonths(currentMonthJST(), -1));
  const { data, error, reload } = useApi<any[]>("/invoices");
  const { data: cands, reload: reloadC } = useApi<any[]>(`/invoices/candidates?month=${month}`);
  const create = async (company_id: number) => {
    const r = await attempt(() => api.post("/invoices", { company_id, month }), "下書きを作成しました");
    if (r) navigate(`/invoices/${r.id}`);
  };
  return <Page title="請求書" sub="発行・送付はマネージャー以上。月次の売上から下書きを作り、確認して発行 → 送付 → 入金確認。">
    <section className="card">
      <div className="row-head"><h2>請求書の作成</h2><MonthPicker value={month} onChange={(m) => { setMonth(m); reloadC(); }} /></div>
      {!cands ? <Loading /> : cands.length === 0 ? <p className="muted">{month} 分で未請求の月次行はありません。</p> :
        <table><thead><tr><th>取引先</th><th className="r">件数</th><th className="r">小計（税抜）</th><th>確認</th><th></th></tr></thead>
          <tbody>{cands.map((c) => <tr key={c.company_id}>
            <td>{c.company_name}</td><td className="r">{c.count}</td><td className="r"><Money v={c.subtotal} /></td>
            <td>{c.unconfirmed ? <span className="error-text">未確認・稼働未入力 {c.unconfirmed}件</span> : "OK"}</td>
            <td><button className="primary sm" onClick={() => create(c.company_id)}>下書きを作成</button></td>
          </tr>)}</tbody></table>}
    </section>
    {!data ? <Loading error={error} /> : <div className="table-wrap"><table className="list">
      <thead><tr><th>番号</th><th>対象月</th><th>取引先</th><th>状態</th><th className="r">合計（税込）</th><th>発行日</th><th>支払期限</th><th>送付</th><th>入金</th></tr></thead>
      <tbody>{data.map((i) => <tr key={i.id} className="clickable" onClick={() => navigate(`/invoices/${i.id}`)}>
        <td><Link to={`/invoices/${i.id}`}>{i.number}</Link></td><td>{i.month}</td><td>{i.company_name}</td>
        <td><Badge kind={STATUS_KIND[i.status]}>{INVOICE_STATUS[i.status]}</Badge></td><td className="r"><Money v={i.total} /></td>
        <td>{i.issue_date}</td><td className={["issued", "sent"].includes(i.status) && i.due_date < new Date().toISOString().slice(0, 10) ? "error-text" : ""}>{i.due_date}</td>
        <td className="small">{i.sent_at?.slice(0, 10)}</td><td className="small">{i.paid_at}</td>
      </tr>)}</tbody></table>{!data.length && <p className="muted pad">請求書はまだありません。</p>}</div>}
    <button className="ghost" onClick={reload}>再読み込み</button>
  </Page>;
}

export function InvoiceDetail({ id }: { id: number }) {
  const { data, error, reload } = useApi<any>(`/invoices/${id}`);
  const [edit, setEdit] = useState<any>(null);
  const [send, setSend] = useState<any>(null);
  useEffect(() => { if (data) setEdit(null); }, [data]);
  if (!data) return <Page title="請求書"><Loading error={error} /></Page>;
  const i = data.invoice;
  const act = async (path: string, body: any, msg: string) => { const ok = await attempt(() => api.post(`/invoices/${id}/${path}`, body), msg); if (ok) reload(); return ok; };
  const print = () => {
    const w = window.open("", "_blank");
    if (!w) return;
    w.document.write(`<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>${i.number}</title><style>@page{size:A4;margin:12mm}body{margin:0}</style></head><body>${data.html}</body></html>`);
    w.document.close(); w.focus(); setTimeout(() => w.print(), 300);
  };
  return <Page title={`請求書 ${i.number}`} sub={<><Badge kind={STATUS_KIND[i.status]}>{INVOICE_STATUS[i.status]}</Badge> {data.company.name} ／ {i.month}分 ／ {yen(i.total)}</>}
    actions={<>
      <button onClick={print}>印刷・PDF保存</button>
      {i.status === "draft" && <>
        <button onClick={() => setEdit({ issue_date: i.issue_date, due_date: i.due_date, subject: i.subject, notes: i.notes, items: data.items.map((x: any) => ({ ...x })) })}>編集</button>
        <button className="danger" onClick={async () => { if (confirm("下書きを削除しますか？") && await attempt(() => api.del(`/invoices/${id}`), "削除しました")) navigate("/invoices"); }}>削除</button>
        <button className="primary" onClick={() => confirm("この内容で発行します。発行後は編集できません。よろしいですか？") && act("issue", {}, "発行しました")}>発行する</button>
      </>}
      {["issued", "sent"].includes(i.status) && <>
        <button className="primary" onClick={() => setSend({ to: data.company.billing_email || data.company.contact_email || "", cc: "", message: "" })}>{i.status === "sent" ? "再送付" : "送付する"}</button>
        <button onClick={() => { const d = prompt("入金日（YYYY-MM-DD）", new Date().toISOString().slice(0, 10)); if (d) act("paid", { paid_at: d }, "入金済みにしました"); }}>入金済みにする</button>
        <button className="danger" onClick={() => confirm("この請求書を取消します（月次行は未請求に戻ります）。よろしいですか？") && act("void", {}, "取消しました")}>取消</button>
      </>}
    </>}>
    <div className="meta-line">
      {i.issued_at && <span>発行：{i.issued_at.slice(0, 16)}</span>}{i.sent_at && <span>送付：{i.sent_at.slice(0, 16)}（{i.sent_to}）</span>}{i.paid_at && <span>入金：{i.paid_at}</span>}
    </div>
    <div className="invoice-preview" dangerouslySetInnerHTML={{ __html: data.html }} />

    {edit && <Modal title="請求書の編集" onClose={() => setEdit(null)} wide>
      <div className="field-form"><div className="grid">
        <label>発行日<input type="date" value={edit.issue_date} onChange={(e) => setEdit({ ...edit, issue_date: e.target.value })} /></label>
        <label>支払期限<input type="date" value={edit.due_date} onChange={(e) => setEdit({ ...edit, due_date: e.target.value })} /></label>
        <label className="wide">件名<input value={edit.subject ?? ""} onChange={(e) => setEdit({ ...edit, subject: e.target.value })} /></label>
      </div></div>
      <table className="items"><thead><tr><th>品目</th><th>数量</th><th>単位</th><th>単価</th><th className="r">金額</th><th></th></tr></thead>
        <tbody>{edit.items.map((it: any, k: number) => {
          const set = (p: any) => setEdit({ ...edit, items: edit.items.map((x: any, j: number) => (j === k ? { ...x, ...p } : x)) });
          return <tr key={k}>
            <td><input value={it.description} onChange={(e) => set({ description: e.target.value })} /></td>
            <td><input type="number" step="any" className="w6" value={it.quantity} onChange={(e) => set({ quantity: e.target.value })} /></td>
            <td><input className="w4" value={it.unit} onChange={(e) => set({ unit: e.target.value })} /></td>
            <td><input type="number" className="w10" value={it.unit_price} onChange={(e) => set({ unit_price: e.target.value })} /></td>
            <td className="r">{yen(Math.round((Number(it.quantity) || 0) * (Number(it.unit_price) || 0)))}</td>
            <td><button className="sm ghost" onClick={() => setEdit({ ...edit, items: edit.items.filter((_: any, j: number) => j !== k) })}>✕</button></td>
          </tr>;
        })}</tbody></table>
      <button className="sm" onClick={() => setEdit({ ...edit, items: [...edit.items, { description: "", quantity: 1, unit: "式", unit_price: 0 }] })}>＋明細（交通費・超過精算など）</button>
      <label className="block-label">備考<textarea rows={3} value={edit.notes ?? ""} onChange={(e) => setEdit({ ...edit, notes: e.target.value })} /></label>
      <div className="form-foot"><button onClick={() => setEdit(null)}>キャンセル</button><button className="primary" onClick={async () => { if (await attempt(() => api.put(`/invoices/${id}`, edit), "保存しました")) reload(); }}>保存</button></div>
    </Modal>}

    {send && <Modal title="請求書の送付" onClose={() => setSend(null)}>
      <div className="field-form"><div className="grid">
        <label className="wide">宛先メール<input type="email" value={send.to} onChange={(e) => setSend({ ...send, to: e.target.value })} /></label>
        <label className="wide">CC（カンマ区切り）<input value={send.cc} onChange={(e) => setSend({ ...send, cc: e.target.value })} /></label>
        <label className="wide">本文（空欄なら定型文）<textarea rows={5} value={send.message} onChange={(e) => setSend({ ...send, message: e.target.value })} /></label>
      </div></div>
      <p className="note">メールには請求書を本文として載せます。PDF を添付したい場合は「印刷・PDF保存」で保存し、ご自身のメールで送ってから「送付済みにする」を押してください。</p>
      <div className="form-foot">
        <button onClick={async () => { if (await act("send", { markOnly: true }, "送付済みにしました")) setSend(null); }}>送付済みにする（手動で送った）</button>
        <button className="primary" onClick={async () => { if (await act("send", send, "送付しました")) setSend(null); }}>メールで送付</button>
      </div>
    </Modal>}
  </Page>;
}
