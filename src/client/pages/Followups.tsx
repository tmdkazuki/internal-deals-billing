import { useEffect, useState } from "react";
import { api } from "../api";
import { currentMonthJST, todayJST } from "../../shared/calc";
import { FOLLOW_FIELDS } from "../fields";
import { attempt, FieldForm, Link, Loading, Modal, MonthPicker, Page, navigate, useApi, useLocation, useMe } from "../ui";
import { DoneCell } from "./Monthly";

export default function Followups() {
  const { query } = useLocation();
  const me = useMe();
  const [month, setMonth] = useState(query.get("month") || currentMonthJST());
  const [side, setSide] = useState("");
  const [mine, setMine] = useState(false);
  const { data, error, reload, setData } = useApi<any>(`/followups?month=${month}`);
  const [edit, setEdit] = useState<any>(null);
  useEffect(() => { if (data && location.hash) document.querySelector(location.hash)?.scrollIntoView({ block: "center" }); }, [data]);
  const patch = async (id: number, body: any) => {
    const ok = await attempt(() => api.patch(`/followups/${id}`, body));
    if (ok) setData((d: any) => ({ ...d, rows: d.rows.map((r: any) => (r.id === id ? { ...r, ...body } : r)) }));
  };
  const rows = data ? data.rows.filter((r: any) => (!side || r.side === side) && (!mine || r.owner_id === me.id)) : [];
  const open = rows.filter((r: any) => !r.contacted_at || !r.recorded_at).length;

  return <Page title="フォロー" sub="案件側（顧客）・要員側（BP・要員）への毎月の連絡と、ヒアリング内容の記録"
    actions={<MonthPicker value={month} onChange={(m) => { setMonth(m); navigate(`/followups?month=${m}`, true); }} />}>
    <div className="filters">
      <select value={side} onChange={(e) => setSide(e.target.value)}><option value="">案件側・要員側</option><option value="client">案件側のみ</option><option value="resource">要員側のみ</option></select>
      <label className="check"><input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} />自分の担当だけ</label>
      <span className="muted">{rows.length}件（未完了 {open}件）</span>
    </div>
    {!data ? <Loading error={error} /> : <div className="table-wrap"><table>
      <thead><tr><th>案件</th><th>側</th><th>担当（自社）</th><th>連絡先</th><th>連絡済</th><th>記録済</th><th>担当業務</th><th>増員予定</th><th>フェーズ</th><th>市場感・単価</th><th>所感</th><th></th></tr></thead>
      <tbody>{rows.map((r: any) => <tr key={r.id} id={`f${r.id}`}>
        <td><small className="muted">{r.client_name}</small><br /><Link to={`/deals/${r.deal_id}`}>{r.project_name}</Link><small className="muted">／{r.engineer_name}</small></td>
        <td>{r.side === "client" ? "案件側" : "要員側"}</td><td>{r.owner_name ?? <span className="error-text">未割当</span>}</td><td>{r.contact_person}</td>
        <td><DoneCell done={r.contacted_at} due={r.contact_due} onChange={(v) => patch(r.id, { contacted_at: v })} /></td>
        <td><DoneCell done={r.recorded_at} due={r.record_due} onChange={(v) => patch(r.id, { recorded_at: v })} /></td>
        <td className="clip">{r.duties}</td><td className="clip">{r.headcount_plan}</td><td className="clip">{r.phase}</td><td className="clip">{r.market_price}</td><td className="clip">{r.impression}</td>
        <td><button className="sm" onClick={() => setEdit(r)}>記録する</button></td>
      </tr>)}</tbody>
    </table>{!data.rows.length && <p className="muted pad">この月のフォロー行はまだありません（「月次・経理」で月次行を作成すると、案件側・要員側のフォロー行も作られます）。</p>}</div>}
    {edit && <Modal title={`${edit.side === "client" ? "案件側" : "要員側"}フォロー：${edit.project_name}（${edit.month}）`} onClose={() => setEdit(null)} wide>
      <p><button className="sm" onClick={async () => { const ok = await attempt(() => api.post(`/followups/${edit.id}/copy-prev`), "前月の内容を引き継ぎました"); if (ok) { setEdit(null); reload(); } }}>前月の内容を引き継ぐ（空欄のみ）</button></p>
      <FieldForm groups={FOLLOW_FIELDS} value={edit} onChange={setEdit} />
      <div className="form-foot"><button onClick={() => setEdit(null)}>閉じる</button><button className="primary" onClick={async () => {
        const body: any = {}; for (const g of FOLLOW_FIELDS) for (const f of g.fields) body[f.key] = edit[f.key];
        if (!body.recorded_at && (body.impression || body.duties)) body.recorded_at = todayJST();
        await patch(edit.id, body); setEdit(null); reload();
      }}>保存</button></div>
    </Modal>}
  </Page>;
}
