import { useEffect, useState } from "react";
import { api } from "../api";
import { yen } from "../../shared/calc";
import { HEARING_GROUPS, HEARING_STATUSES } from "../fields";
import { attempt, Badge, FieldForm, Link, Loading, Page, matches, navigate, useApi, useCan, useMe } from "../ui";

export function HearingList() {
  const { data, error } = useApi<any[]>("/hearings");
  const [q, setQ] = useState("");
  const [view, setView] = useState<"board" | "list">("board");
  const rows = (data ?? []).filter((h) => matches(q, h.title, h.company_label, h.owner_name, h.skills_required));
  return <Page title="ヒアリング" sub="新規案件・要員の聞き取り内容と商談状況。成約したら「案件化」で案件に登録できます。"
    actions={<><button onClick={() => setView(view === "board" ? "list" : "board")}>{view === "board" ? "一覧表示" : "ボード表示"}</button><Link to="/hearings/new" className="btn primary">＋ヒアリング</Link></>}>
    <div className="filters"><input placeholder="件名・会社・担当・スキルで検索" value={q} onChange={(e) => setQ(e.target.value)} /></div>
    {!data ? <Loading error={error} /> : view === "board" ? <div className="board">
      {HEARING_STATUSES.map((s) => <div key={s} className="lane"><h3>{s}<span>{rows.filter((h) => h.status === s).length}</span></h3>
        {rows.filter((h) => h.status === s).map((h) => <Link key={h.id} to={`/hearings/${h.id}`} className="lane-card">
          <b>{h.title}</b><span>{h.company_label}</span>
          <span className="muted small">{h.kind === "engineer" ? "要員" : "案件"}・{h.owner_name ?? "担当未定"}{h.price_max ? `・〜${yen(h.price_max)}` : ""}</span>
          {h.next_action_date && <span className="small">次：{h.next_action}（{h.next_action_date}）</span>}
        </Link>)}
      </div>)}
    </div> : <div className="table-wrap"><table>
      <thead><tr><th>状況</th><th>件名</th><th>会社</th><th>種別</th><th>担当</th><th>単価</th><th>開始</th><th>次アクション</th><th>更新</th></tr></thead>
      <tbody>{rows.map((h) => <tr key={h.id} className="clickable" onClick={() => navigate(`/hearings/${h.id}`)}>
        <td><Badge kind="info">{h.status}</Badge></td><td>{h.title}</td><td>{h.company_label}</td><td>{h.kind === "engineer" ? "要員" : "案件"}</td><td>{h.owner_name}</td>
        <td>{h.price_min || h.price_max ? `${yen(h.price_min)}〜${yen(h.price_max)}` : ""}</td><td>{h.start_date}</td><td>{h.next_action} {h.next_action_date}</td><td className="small">{h.updated_at?.slice(0, 10)}</td>
      </tr>)}</tbody></table></div>}
  </Page>;
}

export function HearingEdit({ id }: { id?: number }) {
  const me = useMe();
  const can = useCan();
  const { data, error } = useApi<any>(id ? `/hearings/${id}` : null);
  const [v, setV] = useState<Record<string, any> | null>(id ? null : { kind: "project", status: "ヒアリング中", owner_id: me.id });
  useEffect(() => { if (data) setV(data); }, [data]);
  if (!v) return <Page title="ヒアリング"><Loading error={error} /></Page>;
  const save = async () => {
    const r = await attempt(() => (id ? api.put(`/hearings/${id}`, v) : api.post("/hearings", v)), "保存しました");
    if (r && !id) navigate(`/hearings/${r.id}`, true);
    return !!r;
  };
  return <Page title={id ? v.title : "ヒアリングの登録"}
    actions={<>
      {id && (v.deal_id ? <Link to={`/deals/${v.deal_id}`} className="btn">案件を開く</Link> :
        <button onClick={async () => { if (!(await save())) return; const r = await attempt(() => api.post(`/hearings/${id}/convert`), "案件に登録しました（状態：予定）"); if (r) navigate(`/deals/${r.id}/edit`); }}>案件化する</button>)}
      {id && can("manager") && <button className="danger" onClick={async () => { if (confirm("削除しますか？")) { if (await attempt(() => api.del(`/hearings/${id}`))) navigate("/hearings"); } }}>削除</button>}
      <button className="primary" onClick={save}>保存</button>
    </>}>
    <details className="card guide"><summary>ヒアリングで確認すること（チェックリスト）</summary>
      <ul>
        <li>なぜ今人が必要か（背景・目的）／ 既存メンバー構成とポジション</li>
        <li>具体的な業務内容・工程（要件定義〜運用のどこか）・使用技術</li>
        <li>必須／尚可スキル、人物面（コミュニケーション・リーダー経験など）</li>
        <li>開始時期・期間・稼働（精算幅）・勤務地・リモート可否</li>
        <li>単価（予算上限）・支払いサイト・商流（何次請けか、再委託可否）</li>
        <li>面談回数・決裁者・選考スピード・競合（他社にも依頼しているか）</li>
        <li>制約（外国籍・年齢・個人事業主可否）・今後の増員予定・KGI/KPI</li>
      </ul>
    </details>
    <FieldForm groups={HEARING_GROUPS} value={v} onChange={setV} />
    <div className="form-foot"><button className="primary" onClick={save}>保存</button></div>
  </Page>;
}
