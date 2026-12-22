import { useEffect, useState } from "react";
import { api } from "../api";
import { todayJST } from "../../shared/calc";
import { DOC_TYPES } from "../fields";
import { attempt, Badge, FieldForm, Link, Loading, Modal, Page, STATUS_LABEL, matches, toast, useApi, useCan, useLookups, type FieldGroup } from "../ui";

const UPLOAD_GROUPS: FieldGroup[] = [{
  title: "書類の内容",
  fields: [
    { key: "status", label: "状態", type: "select", options: ["未着手", "送付済", "締結済", "失効"] },
    { key: "signed_date", label: "締結日・受領/送付日", type: "date" },
    { key: "valid_from", label: "有効期間（開始）", type: "date" },
    { key: "valid_to", label: "有効期間（終了）", type: "date", hint: "注文書・個別契約書は、この日まで案件一覧で ○ になります（空欄なら期限なし）" },
    { key: "notes", label: "メモ", type: "textarea" },
  ],
}];

/** 契約書類のマーク：ok＝あり（緑）、無ければ赤。notNeeded なら灰色の「不要」 */
export function DocMark({ ok, notNeeded, okText = "あり", ngText = "なし", title }: { ok: boolean; notNeeded?: boolean; okText?: string; ngText?: string; title?: string }) {
  if (notNeeded) return <span className="muted small" title={title}>— 不要</span>;
  return ok ? <span className="ok-text" title={title}>○ {okText}</span> : <b className="error-text" title={title}>✕ {ngText}</b>;
}

/** 取引先の基本契約書・NDA の状態 */
export function CompanyDocMarks({ basic, nda, ndaRequired }: { basic: any; nda: any; ndaRequired: any }) {
  return <span className="doc-marks">
    <span>基本契約 <DocMark ok={!!basic} ngText="未締結" /></span>
    <span>NDA <DocMark ok={!!nda} notNeeded={!ndaRequired && !nda} ngText="未締結" /></span>
  </span>;
}

export function UploadButton({ dealId, companyId, onDone, preset, label = "＋書類を登録", className = "primary" }: { dealId?: number; companyId?: number | null; onDone: () => void; preset?: Record<string, any>; label?: string; className?: string }) {
  const [open, setOpen] = useState(false);
  const [v, setV] = useState<Record<string, any>>({});
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const lk = useLookups();
  const { data: deals } = useApi<any[]>(open ? "/deals?status=" : null);
  const start = () => { setV({ status: "締結済", company_id: companyId ?? null, deal_id: dealId ?? null, signed_date: todayJST(), ...preset }); setFile(null); setOpen(true); };
  const deal = (deals ?? []).find((d) => d.id === v.deal_id);
  const engCompany = (d: any) => lk.engineers.find((e) => e.id === d.engineer_id)?.company_id ?? null;
  const related = (d: any) => !!v.company_id && (d.client_company_id === v.company_id || engCompany(d) === v.company_id);
  // 案件を選んだら側を決め、有効期間が空ならその側の契約期間を入れる
  const pickDeal = (id: number | null, companyId = v.company_id, base = v) => {
    const d = (deals ?? []).find((x) => x.id === id);
    if (!d) return setV({ ...base, company_id: companyId, deal_id: null });
    const side = base.side && base.deal_id === id ? base.side : d.client_company_id === companyId ? "client" : "resource";
    const p = side === "client" ? "client" : "resource";
    setV({ ...base, company_id: companyId, deal_id: id, side,
      valid_from: base.valid_from ?? d[`${p}_contract_start`] ?? null, valid_to: base.valid_to ?? d[`${p}_contract_end`] ?? null });
  };
  // 案件の画面から開いたとき：案件の一覧が届いたら、有効期間などを案件から入れる
  useEffect(() => { if (open && dealId && deals && v.deal_id === dealId && v.valid_to === undefined) pickDeal(dealId, v.company_id, v); }, [open, deals]);
  const submit = async () => {
    if (!v.doc_type) return toast("書類の種類を選んでください");
    if (!v.company_id) return toast("取引先を選んでください");
    const fd = new FormData();
    for (const [k, x] of Object.entries(v)) if (x != null && x !== "") fd.append(k, String(x));
    if (file) fd.append("file", file);
    setBusy(true);
    const ok = await attempt(() => api.post("/documents", fd), "登録しました");
    setBusy(false);
    if (ok) { setOpen(false); onDone(); }
  };
  return <>
    <button className={className} onClick={start}>{label}</button>
    {open && <Modal title="書類の登録" onClose={() => setOpen(false)}>
      <div className="field-form"><fieldset><legend>種類と紐づけ先</legend><div className="grid cols-3">
        <label><span className="lbl">種類<em>*</em></span><select value={v.doc_type ?? ""} onChange={(e) => setV({ ...v, doc_type: e.target.value || null })}>
          <option value="">—</option>{DOC_TYPES.map((t) => <option key={t}>{t}</option>)}</select></label>
        <label><span className="lbl">取引先<em>*</em></span><select value={v.company_id ?? ""} onChange={(e) => { const id = Number(e.target.value) || null; pickDeal(v.deal_id, id, { ...v, side: null }); }}>
          <option value="">— 選んでください —</option>
          {lk.companies.map((c) => <option key={c.id} value={c.id}>{c.name}（{c.kind === "bp" ? "要員会社" : c.kind === "both" ? "案件会社・要員会社" : "案件会社"}）</option>)}</select></label>
        <label><span className="lbl">案件（任意）</span><select value={v.deal_id ?? ""} disabled={!!dealId} onChange={(e) => pickDeal(Number(e.target.value) || null)}>
          <option value="">案件に紐づけない（基本契約書・NDA など）</option>
          {[["この取引先の案件", (deals ?? []).filter(related)], ["そのほかの案件", (deals ?? []).filter((d) => !related(d))]].map(([label, list]: any) => list.length > 0 &&
            <optgroup key={label} label={label}>{list.map((d: any) => <option key={d.id} value={d.id}>{d.project_name}{d.engineer_name ? `／${d.engineer_name}` : ""}（{STATUS_LABEL[d.status]}）</option>)}</optgroup>)}
          {dealId && !deal && <option value={dealId}>この案件</option>}
        </select></label>
        {v.deal_id && <label><span className="lbl">側</span><select value={v.side ?? ""} onChange={(e) => setV({ ...v, side: e.target.value || null })}>
          <option value="client">案件側（顧客から受注）</option><option value="resource">要員側（BP・要員へ委託）</option></select></label>}
      </div>
        <p className="muted small">基本契約書・秘密保持契約書は取引先だけに、注文書・個別契約書は取引先と案件の両方に紐づけます。案件を選ぶと、側（取引先が案件会社なら案件側、それ以外は要員側）と有効期間（契約期間）を自動で入れます。</p>
      </fieldset></div>
      <FieldForm groups={UPLOAD_GROUPS} value={v} onChange={setV} />
      <label className="file">ファイル（PDF など・20MBまで。無くても登録できます）<input type="file" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></label>
      {["注文書", "個別契約書"].includes(v.doc_type) && !v.deal_id && <p className="note">注文書・個別契約書は案件を選んでください。案件に紐づけると、有効期間の終了日まで案件一覧で ○ になります。</p>}
      <div className="form-foot"><button onClick={() => setOpen(false)}>キャンセル</button><button className="primary" disabled={busy} onClick={submit}>登録</button></div>
    </Modal>}
  </>;
}

/** D1 の UTC 日時を日本時間の「YYYY-MM-DD HH:MM」に */
const jst = (utc: string) => new Date(Date.parse(utc.replace(" ", "T") + "Z") + 9 * 3600000).toISOString().slice(0, 16).replace("T", " ");

/** 書類をメールで送る（送信元は設定の「契約書類」用） */
function SendDocument({ doc, onClose, onDone }: { doc: any; onClose: () => void; onDone: () => void }) {
  const { data, error } = useApi<any>(`/documents/${doc.id}/mail-draft`);
  const [v, setV] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (data) setV({ to: data.to, cc: "", subject: data.subject, message: data.message }); }, [data]);
  const send = async (markOnly: boolean) => {
    setBusy(true);
    const r = await attempt(() => api.post(`/documents/${doc.id}/send`, markOnly ? { markOnly: true } : v), markOnly ? "送付済みにしました" : "送付しました");
    setBusy(false);
    if (r) { onDone(); onClose(); }
  };
  return <Modal title={`${doc.doc_type}の送付`} onClose={onClose}>
    {!v ? <Loading error={error} /> : <div className="field-form"><div className="grid">
      {data.sentAt && <p className="note wide">前回の送付：{jst(data.sentAt)}（{data.sentTo}）</p>}
      <label className="wide">宛先メール（複数はカンマ区切り）<input type="email" multiple value={v.to} onChange={(e) => setV({ ...v, to: e.target.value })} /></label>
      <label className="wide">CC（カンマ区切り）<input value={v.cc} onChange={(e) => setV({ ...v, cc: e.target.value })} /></label>
      <label className="wide">件名<input value={v.subject} onChange={(e) => setV({ ...v, subject: e.target.value })} /></label>
      <label className="wide">本文<textarea rows={8} value={v.message} onChange={(e) => setV({ ...v, message: e.target.value })} /></label>
      <p className="wide muted small">添付：{data.filename ?? "（ファイルなし）"}。差出人・返信先は「設定 → メール送信」の「契約書類」のアドレスです。</p>
    </div>
      <div className="form-foot">
        <button onClick={onClose}>キャンセル</button>
        <button disabled={busy} onClick={() => send(true)}>送付済みにする（手動で送った）</button>
        <button className="primary" disabled={busy || !data.hasFile} onClick={() => send(false)}>メールで送付</button>
      </div></div>}
  </Modal>;
}

/** canSend：書類を送れるか（案件の画面では担当者かどうか、書類一覧では権限から判断） */
export function DocumentList({ rows, onChange, canSend }: { rows: any[]; onChange: () => void; canSend?: boolean }) {
  const can = useCan();
  const today = todayJST();
  const [sending, setSending] = useState<any>(null);
  const sendable = (d: any) => (canSend ?? true) && (can("manager") || !!d.deal_id);
  const editable = (d: any) => can("manager") || !d.deal_id || (canSend ?? true);
  const setStatus = async (d: any, status: string) => { if (await attempt(() => api.patch(`/documents/${d.id}`, { status }), "状態を変更しました")) onChange(); };
  return <div className="table-wrap"><table>
    <thead><tr><th>種類</th><th>側</th><th>取引先</th><th>案件</th><th>状態</th><th>締結日</th><th>有効期間</th><th>ファイル</th><th>送付</th><th>メモ</th><th></th></tr></thead>
    <tbody>{rows.map((d) => <tr key={d.id}>
      <td>{d.doc_type}</td><td>{d.side === "client" ? "案件側" : d.side === "resource" ? "要員側" : ""}</td><td>{d.company_name}</td>
      <td>{d.deal_id && <Link to={`/deals/${d.deal_id}`}>{d.project_name ?? "案件"}</Link>}</td>
      <td>{editable(d)
        ? <select className={`status-select st-${d.status}`} value={d.status} onChange={(e) => setStatus(d, e.target.value)}>{["未着手", "送付済", "締結済", "失効"].map((s) => <option key={s}>{s}</option>)}</select>
        : <Badge kind={d.status === "締結済" ? "active" : d.status === "失効" ? "ended" : "soon"}>{d.status}</Badge>}</td><td>{d.signed_date}</td>
      <td className={d.valid_to && d.valid_to < today ? "error-text" : ""}>{d.valid_from ?? ""}{(d.valid_from || d.valid_to) && "〜"}{d.valid_to ?? ""}</td>
      <td>{d.filename ? <a href={`/api/documents/${d.id}/file`}>{d.filename}</a> : <span className="muted">なし</span>}</td>
      <td className="small">{d.sent_at ? <span title={d.sent_to}>{jst(d.sent_at).slice(0, 10)} 送付済</span> : ""}</td>
      <td className="clip">{d.notes}</td>
      <td className="nowrap">{d.filename && (sendable(d)
        ? <button className="sm" onClick={() => setSending(d)}>メールで送付</button>
        : <button className="sm" disabled title="案件の書類は担当者とマネージャー以上、取引先の書類はマネージャー以上が送れます">送付（権限なし）</button>)}
        {can("manager") && <button className="sm danger" onClick={async () => { if (confirm("この書類を削除しますか？")) { await attempt(() => api.del(`/documents/${d.id}`), "削除しました"); onChange(); } }}>削除</button>}</td>
    </tr>)}</tbody>
  </table>{!rows.length && <p className="muted pad">書類はまだありません。</p>}
    {sending && <SendDocument doc={sending} onClose={() => setSending(null)} onDone={onChange} />}</div>;
}

export default function Documents() {
  const { data, error, reload } = useApi<any[]>("/documents");
  const [q, setQ] = useState("");
  const [type, setType] = useState("");
  const { data: companies } = useApi<any[]>("/companies");
  const rows = (data ?? []).filter((d) => (!type || d.doc_type === type) && matches(q, d.company_name, d.project_name, d.filename, d.notes));
  // 稼働中の案件があるのに、基本契約書（必須）・NDA（必要な会社だけ）が締結されていない取引先
  const missing = (companies ?? []).filter((c) => c.active_deals > 0 || c.active_bp_deals > 0).map((c) => ({
    name: c.name,
    lacks: [!c.has_basic && "基本契約書", c.nda_required && !c.has_nda && "秘密保持契約書"].filter(Boolean) as string[],
  })).filter((x) => x.lacks.length);
  return <Page title="契約書類" sub="基本契約書・秘密保持契約書・個別契約・注文書などを保管（Cloudflare R2）" actions={<UploadButton onDone={reload} />}>
    {missing.length > 0 && <div className="notice">稼働中の案件があるのに、締結済みの契約書が登録されていない取引先（NDA が要らない会社は「取引先」で「不要」にできます）：
      <ul>{missing.map((m) => <li key={m.name}>{m.name}：<b className="error-text">{m.lacks.join("・")}</b></li>)}</ul></div>}
    <div className="filters">
      <input placeholder="取引先・案件・ファイル名で検索" value={q} onChange={(e) => setQ(e.target.value)} />
      <select value={type} onChange={(e) => setType(e.target.value)}><option value="">すべての種類</option>{DOC_TYPES.map((t) => <option key={t}>{t}</option>)}</select>
    </div>
    {!data ? <Loading error={error} /> : <DocumentList rows={rows} onChange={reload} />}
  </Page>;
}
