import { useState } from "react";
import { api } from "../api";
import { todayJST } from "../../shared/calc";
import { DOC_TYPES } from "../fields";
import { attempt, Badge, FieldForm, Link, Loading, Modal, Page, matches, useApi, useCan, type FieldGroup } from "../ui";

const UPLOAD_GROUPS: FieldGroup[] = [{
  title: "書類",
  fields: [
    { key: "doc_type", label: "種類", type: "select", options: DOC_TYPES, required: true },
    { key: "side", label: "側", type: "select", options: [["client", "案件側（顧客）"], ["resource", "要員側（BP・要員）"]] },
    { key: "company_id", label: "取引先", type: "client", hint: "基本契約書・NDA は取引先に紐づけます" },
    { key: "status", label: "状態", type: "select", options: ["未着手", "送付済", "締結済", "失効"] },
    { key: "signed_date", label: "締結日・受領/送付日", type: "date" },
    { key: "valid_from", label: "有効期間（開始）", type: "date" },
    { key: "valid_to", label: "有効期間（終了）", type: "date" },
    { key: "notes", label: "メモ", type: "textarea" },
  ],
}];

export function UploadButton({ dealId, companyId, onDone }: { dealId?: number; companyId?: number | null; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [v, setV] = useState<Record<string, any>>({});
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const start = () => { setV({ status: "締結済", company_id: companyId ?? null, signed_date: todayJST() }); setFile(null); setOpen(true); };
  const submit = async () => {
    const fd = new FormData();
    for (const [k, x] of Object.entries(v)) if (x != null && x !== "") fd.append(k, String(x));
    if (dealId) fd.append("deal_id", String(dealId));
    if (file) fd.append("file", file);
    setBusy(true);
    const ok = await attempt(() => api.post("/documents", fd), "登録しました");
    setBusy(false);
    if (ok) { setOpen(false); onDone(); }
  };
  return <>
    <button className="primary" onClick={start}>＋書類を登録</button>
    {open && <Modal title="書類の登録" onClose={() => setOpen(false)}>
      <FieldForm groups={UPLOAD_GROUPS} value={v} onChange={setV} />
      <label className="file">ファイル（PDF など・20MBまで。無くても登録できます）<input type="file" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></label>
      {v.doc_type === "注文書" && dealId && <p className="note">注文書を登録すると、案件の「注文書受領日／送付日」が空欄なら自動で入ります。</p>}
      <div className="form-foot"><button onClick={() => setOpen(false)}>キャンセル</button><button className="primary" disabled={busy} onClick={submit}>登録</button></div>
    </Modal>}
  </>;
}

export function DocumentList({ rows, onChange }: { rows: any[]; onChange: () => void }) {
  const can = useCan();
  const today = todayJST();
  return <div className="table-wrap"><table>
    <thead><tr><th>種類</th><th>側</th><th>取引先</th><th>案件</th><th>状態</th><th>締結日</th><th>有効期間</th><th>ファイル</th><th>メモ</th><th></th></tr></thead>
    <tbody>{rows.map((d) => <tr key={d.id}>
      <td>{d.doc_type}</td><td>{d.side === "client" ? "案件側" : d.side === "resource" ? "要員側" : ""}</td><td>{d.company_name}</td>
      <td>{d.deal_id && <Link to={`/deals/${d.deal_id}`}>{d.project_name ?? "案件"}</Link>}</td>
      <td><Badge kind={d.status === "締結済" ? "active" : d.status === "失効" ? "ended" : "soon"}>{d.status}</Badge></td><td>{d.signed_date}</td>
      <td className={d.valid_to && d.valid_to < today ? "error-text" : ""}>{d.valid_from ?? ""}{(d.valid_from || d.valid_to) && "〜"}{d.valid_to ?? ""}</td>
      <td>{d.filename ? <a href={`/api/documents/${d.id}/file`}>{d.filename}</a> : <span className="muted">なし</span>}</td>
      <td className="clip">{d.notes}</td>
      <td>{can("manager") && <button className="sm danger" onClick={async () => { if (confirm("この書類を削除しますか？")) { await attempt(() => api.del(`/documents/${d.id}`), "削除しました"); onChange(); } }}>削除</button>}</td>
    </tr>)}</tbody>
  </table>{!rows.length && <p className="muted pad">書類はまだありません。</p>}</div>;
}

export default function Documents() {
  const { data, error, reload } = useApi<any[]>("/documents");
  const [q, setQ] = useState("");
  const [type, setType] = useState("");
  const { data: companies } = useApi<any[]>("/companies");
  const rows = (data ?? []).filter((d) => (!type || d.doc_type === type) && matches(q, d.company_name, d.project_name, d.filename, d.notes));
  // 基本契約書・NDA が無い取引先
  const missing = (companies ?? []).filter((c) => c.active_deals > 0).map((c) => ({
    name: c.name,
    lacks: ["基本契約書", "秘密保持契約書"].filter((t) => !(data ?? []).some((d) => d.company_id === c.id && d.doc_type === t && d.status === "締結済")),
  })).filter((x) => x.lacks.length);
  return <Page title="契約書類" sub="基本契約書・秘密保持契約書・個別契約・注文書などを保管（Cloudflare R2）" actions={<UploadButton onDone={reload} />}>
    {missing.length > 0 && <div className="notice">稼働中の案件があるのに締結済みの書類が登録されていない取引先：
      <ul>{missing.map((m) => <li key={m.name}>{m.name}：{m.lacks.join("・")}</li>)}</ul></div>}
    <div className="filters">
      <input placeholder="取引先・案件・ファイル名で検索" value={q} onChange={(e) => setQ(e.target.value)} />
      <select value={type} onChange={(e) => setType(e.target.value)}><option value="">すべての種類</option>{DOC_TYPES.map((t) => <option key={t}>{t}</option>)}</select>
    </div>
    {!data ? <Loading error={error} /> : <DocumentList rows={rows} onChange={reload} />}
  </Page>;
}
