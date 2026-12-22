import { useState } from "react";
import { api } from "../api";
import { COMPANY_GROUPS, ENGINEER_GROUPS } from "../fields";
import { DocMark } from "./Documents";
import { attempt, FieldForm, Link, Loading, Modal, Page, matches, useApi, useCan, useLookups, type FieldGroup } from "../ui";

function MasterPage({ title, sub, path, groups, columns, addLabel, defaults }: {
  title: string; sub: string; path: string; groups: FieldGroup[]; addLabel: string; defaults: Record<string, any>;
  columns: [string, (r: any, reload: () => void) => React.ReactNode][];
}) {
  const { data, error, reload } = useApi<any[]>(path);
  const lk = useLookups();
  const can = useCan();
  const [edit, setEdit] = useState<any>(null);
  const [q, setQ] = useState("");
  const rows = (data ?? []).filter((r) => matches(q, ...Object.values(r)));
  const save = async () => {
    const ok = await attempt(() => (edit.id ? api.put(`${path}/${edit.id}`, edit) : api.post(path, edit)), "保存しました");
    if (ok) { setEdit(null); reload(); lk.reload(); }
  };
  return <Page title={title} sub={sub} actions={<button className="primary" onClick={() => setEdit({ ...defaults })}>{addLabel}</button>}>
    <div className="filters"><input placeholder="検索" value={q} onChange={(e) => setQ(e.target.value)} /></div>
    {!data ? <Loading error={error} /> : <div className="table-wrap"><table className="list">
      <thead><tr>{columns.map(([h]) => <th key={h}>{h}</th>)}<th></th></tr></thead>
      <tbody>{rows.map((r) => <tr key={r.id}>{columns.map(([h, f]) => <td key={h}>{f(r, reload)}</td>)}
        <td className="nowrap"><button className="sm" onClick={() => setEdit({ ...r })}>編集</button>
          {can("manager") && <button className="sm ghost" onClick={async () => { if (confirm(`${r.name} を削除しますか？`) && await attempt(() => api.del(`${path}/${r.id}`), "削除しました")) { reload(); lk.reload(); } }}>削除</button>}</td>
      </tr>)}</tbody></table>{!rows.length && <p className="muted pad">まだ登録がありません。</p>}</div>}
    {edit && <Modal title={edit.id ? `${edit.name} の編集` : addLabel} onClose={() => setEdit(null)}>
      <FieldForm groups={groups} value={edit} onChange={setEdit} />
      <div className="form-foot"><button onClick={() => setEdit(null)}>キャンセル</button><button className="primary" onClick={save}>保存</button></div>
    </Modal>}
  </Page>;
}

const KIND: Record<string, string> = { client: "案件会社", bp: "BP", both: "両方" };

export function Companies() {
  const setNda = async (r: any, v: number, reload: () => void) => {
    if (await attempt(() => api.put(`/companies/${r.id}`, { nda_required: v }), v ? "NDA を必要にしました" : "NDA を不要にしました")) reload();
  };
  return <MasterPage title="取引先" sub="案件会社（顧客）と要員所属（BP）。基本契約書は必須、秘密保持契約書（NDA）は会社ごとに必要・不要を選べます" path="/companies" groups={COMPANY_GROUPS} addLabel="＋取引先" defaults={{ kind: "client", nda_required: 1 }}
    columns={[
      ["会社名", (r) => <Link to={`/deals?q=${encodeURIComponent(r.name)}`}>{r.name}</Link>], ["区分", (r) => KIND[r.kind]],
      ["担当者", (r) => r.contact_name], ["請求書送付先", (r) => r.billing_email], ["稼働案件", (r) => (r.active_deals + r.active_bp_deals) || ""],
      ["基本契約書", (r) => <DocMark ok={!!r.has_basic} okText="締結済" ngText="未締結" />],
      ["秘密保持契約書", (r, reload) => <span className="nowrap">
        <DocMark ok={!!r.has_nda} okText="締結済" ngText="未締結" notNeeded={!r.nda_required && !r.has_nda} />
        {!r.has_nda && (r.nda_required
          ? <button className="sm ghost" title="この会社とは NDA を結ばない" onClick={() => setNda(r, 0, reload)}>不要にする</button>
          : <button className="sm ghost" onClick={() => setNda(r, 1, reload)}>必要に戻す</button>)}
      </span>],
      ["書類", (r) => r.documents || ""],
    ]} />;
}

export function Engineers() {
  return <MasterPage title="要員" sub="要員と所属（BP）" path="/engineers" groups={ENGINEER_GROUPS} addLabel="＋要員" defaults={{}}
    columns={[
      ["要員名", (r) => <Link to={`/deals?q=${encodeURIComponent(r.name)}`}>{r.name}</Link>], ["要員所属", (r) => r.company_name ?? "自社"],
      ["要員担当者", (r) => r.contact_name], ["スキル", (r) => <span className="clip">{r.skills}</span>], ["稼働案件", (r) => r.active_deals || ""],
    ]} />;
}
