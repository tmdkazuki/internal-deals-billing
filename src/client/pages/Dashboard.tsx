import { useState } from "react";
import { api } from "../api";
import { currentMonthJST, yen } from "../../shared/calc";
import { attempt, Badge, LEVEL_LABEL, Link, Loading, Money, MonthPicker, Page, useApi, useCan } from "../ui";

export default function Dashboard() {
  const [month, setMonth] = useState(currentMonthJST());
  const { data, error, reload } = useApi<any>(`/dashboard?month=${month}`);
  const can = useCan();
  const [filter, setFilter] = useState<string>("mine");
  if (!data) return <Page title="ダッシュボード"><Loading error={error} /></Page>;
  const t = data.totals;
  const maxSales = Math.max(1, ...data.trend.map((x: any) => x.sales));
  const counts = { overdue: 0, today: 0, soon: 0, info: 0 } as Record<string, number>;
  data.alerts.forEach((a: any) => counts[a.level]++);
  const alerts = data.alerts.filter((a: any) => filter === "all" || (filter === "mine" ? a.level !== "info" : a.level === filter));

  return <Page title="ダッシュボード" actions={<MonthPicker value={month} onChange={setMonth} />}>
    {data.missingMonth && <div className="notice">
      {month} の月次行がまだありません。
      <button className="primary sm" onClick={() => attempt(() => api.post("/monthly/ensure", { month }), "月次行を作成しました").then(reload)}>稼働中の案件から作成</button>
    </div>}
    <div className="kpis">
      <div className="kpi"><span>売上</span><b>{yen(t.sales)}</b></div>
      <div className="kpi"><span>要員原価</span><b>{yen(t.cost)}</b></div>
      <div className="kpi"><span>支援費・追加原価</span><b>{yen(t.supportFee)}</b></div>
      <div className="kpi accent"><span>全体の粗利</span><b>{yen(t.gross)}</b><small>粗利率 {t.sales ? ((t.gross / t.sales) * 100).toFixed(1) : "0.0"}%</small></div>
      <div className="kpi"><span>インセン合計</span><b>{yen(t.incentive)}</b></div>
      <div className="kpi"><span>稼働案件</span><b>{data.rows}件</b><small>未対応 {t.openTasks}件</small></div>
    </div>

    <div className="cols">
      <section className="card">
        <h2>期限アラート</h2>
        <div className="chips">
          <button className={filter === "mine" ? "on" : ""} onClick={() => setFilter("mine")}>要対応 {counts.overdue + counts.today + counts.soon}</button>
          <button className={filter === "overdue" ? "on" : ""} onClick={() => setFilter("overdue")}>期限超過 {counts.overdue}</button>
          <button className={filter === "today" ? "on" : ""} onClick={() => setFilter("today")}>本日 {counts.today}</button>
          <button className={filter === "soon" ? "on" : ""} onClick={() => setFilter("soon")}>まもなく {counts.soon}</button>
          <button className={filter === "info" ? "on" : ""} onClick={() => setFilter("info")}>確認 {counts.info}</button>
        </div>
        {alerts.length === 0 ? <p className="muted">該当するアラートはありません。</p> :
          <ul className="alerts">{alerts.slice(0, 60).map((a: any, i: number) => <li key={i} className={a.level}>
            <Badge kind={a.level}>{LEVEL_LABEL[a.level]}</Badge>
            <span className="due">{a.due ?? ""}</span>
            <span className="cat">{a.category}</span>
            <Link to={a.link}>{a.title}</Link>
            <span className="muted">{a.detail}</span>
          </li>)}</ul>}
      </section>

      <section className="card">
        <h2>売上・粗利の推移</h2>
        <div className="bars">{data.trend.map((x: any) => <div key={x.month} className="bar-col" title={`${x.month} 売上 ${yen(x.sales)} / 粗利 ${yen(x.gross)}`}>
          <div className="bar-stack">
            <div className="bar sales" style={{ height: `${(x.sales / maxSales) * 100}%` }} />
            <div className="bar gross" style={{ height: `${(Math.max(0, x.gross) / maxSales) * 100}%` }} />
          </div>
          <span>{Number(x.month.slice(5))}月</span>
        </div>)}</div>
        <div className="legend"><span className="sw sales" />売上 <span className="sw gross" />粗利</div>
      </section>
    </div>

    <section className="card">
      <h2>担当ごとの配分粗利・インセン（{month}）</h2>
      <p className="note">案件側と要員側の自社担当で粗利を半分ずつ計上しています。同じ人が両方を担当する案件は全額がその人に入ります。</p>
      <div className="table-wrap"><table>
        <thead><tr><th>担当</th><th className="r">案件側 粗利</th><th className="r">要員側 粗利</th><th className="r">配分粗利 計</th><th className="r">案件側 インセン</th><th className="r">要員側 インセン</th><th className="r">インセン 計</th><th className="r">要対応アラート</th></tr></thead>
        <tbody>{data.owners.map((o: any) => <tr key={String(o.userId)}>
          <td>{o.name}</td><td className="r"><Money v={o.salesProfit} sign /></td><td className="r"><Money v={o.resourceProfit} sign /></td>
          <td className="r b"><Money v={o.profit} sign /></td><td className="r"><Money v={o.salesIncentive} /></td><td className="r"><Money v={o.resourceIncentive} /></td>
          <td className="r b"><Money v={o.incentive} /></td><td className="r">{o.openAlerts || ""}</td>
        </tr>)}</tbody>
        <tfoot><tr><td>合計</td><td /><td /><td className="r b"><Money v={data.allocated} /></td><td /><td /><td className="r b"><Money v={t.incentive} /></td><td className="r">{data.unassignedOpen ? `未割当 ${data.unassignedOpen}` : ""}</td></tr></tfoot>
      </table></div>
      <p className={data.consistent ? "ok-text" : "error-text"}>配分整合：{data.consistent ? "OK（全体の粗利と配分合計が一致）" : `不一致（全体 ${yen(data.grossTotal)} / 配分 ${yen(data.allocated)}）`}</p>
      {can("manager") && <p><a href={`/api/monthly/export?month=${month}`}>この月の元表形式 CSV をダウンロード</a></p>}
    </section>
  </Page>;
}
