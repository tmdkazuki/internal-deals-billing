import { useState } from "react";
import { addMonths, currentMonthJST } from "../../shared/calc";
import { Link, Loading, Money, Page, useApi } from "../ui";

export default function Incentives() {
  const [from, setFrom] = useState(addMonths(currentMonthJST(), -5));
  const [to, setTo] = useState(currentMonthJST());
  const [basis, setBasis] = useState("pay");
  const [who, setWho] = useState<string>("");
  const { data, error } = useApi<any>(`/reports/incentives?from=${from}&to=${to}&basis=${basis}`);
  const lines: any[] = data?.lines ?? [];
  const months = [...new Set(lines.map((l) => l.month))].sort();
  const people = new Map<string, string>();
  lines.forEach((l) => people.set(String(l.incentive_user_id ?? "none"), l.incentive_user_name));
  const cell = (uid: string, m: string) => lines.filter((l) => String(l.incentive_user_id ?? "none") === uid && l.month === m).reduce((a, l) => a + l.incentive, 0);
  const pcell = (uid: string, m: string) => lines.filter((l) => String(l.user_id ?? "none") === uid && l.month === m).reduce((a, l) => a + l.profit, 0);
  const detail = lines.filter((l) => !who || String(l.incentive_user_id ?? "none") === who || String(l.user_id ?? "none") === who);
  return <Page title="インセンティブ" sub="案件側・要員側それぞれに粗利の半分を計上し、担当ごとの率でインセンを算出">
    <div className="filters">
      <label>期間 <input type="month" value={from} onChange={(e) => setFrom(e.target.value)} /> 〜 <input type="month" value={to} onChange={(e) => setTo(e.target.value)} /></label>
      <select value={basis} onChange={(e) => setBasis(e.target.value)}><option value="pay">報酬支払月で集計</option><option value="target">対象月（稼働月）で集計</option></select>
      <select value={who} onChange={(e) => setWho(e.target.value)}><option value="">全員の明細</option>{[...people].map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select>
    </div>
    {!data ? <Loading error={error} /> : <>
      <section className="card"><h2>担当 × 月（{basis === "pay" ? "報酬支払月" : "対象月"}）</h2>
        <div className="table-wrap"><table>
          <thead><tr><th>担当</th>{months.map((m) => <th key={m} className="r">{m}</th>)}<th className="r">合計</th></tr></thead>
          <tbody>{[...people].map(([k, n]) => <tr key={k}>
            <td>{n}<br /><small className="muted">配分粗利</small></td>
            {months.map((m) => <td key={m} className="r"><b><Money v={cell(k, m)} /></b><br /><small className="muted"><Money v={pcell(k, m)} /></small></td>)}
            <td className="r"><b><Money v={months.reduce((a, m) => a + cell(k, m), 0)} /></b><br /><small className="muted"><Money v={months.reduce((a, m) => a + pcell(k, m), 0)} /></small></td>
          </tr>)}</tbody>
        </table></div>
      </section>
      <section className="card"><h2>明細</h2><div className="table-wrap"><table>
        <thead><tr><th>{basis === "pay" ? "支払月" : "対象月"}</th><th>対象月</th><th>案件</th><th>要員</th><th>側</th><th>粗利担当</th><th className="r">全体粗利</th><th className="r">配分粗利</th><th>インセン担当</th><th className="r">率</th><th className="r">インセン</th></tr></thead>
        <tbody>{detail.map((l, i) => <tr key={i}>
          <td>{l.month}</td><td>{l.target_month}</td><td><Link to={`/deals/${l.deal_id}`}>{l.project_name}</Link><br /><small className="muted">{l.client_name}</small></td><td>{l.engineer_name}</td>
          <td>{l.side}</td><td>{l.user_name}</td><td className="r"><Money v={l.gross} sign /></td><td className="r"><Money v={l.profit} sign /></td><td>{l.incentive_user_name}</td>
          <td className="r">{(l.rate * 100).toFixed(1)}%</td><td className="r b"><Money v={l.incentive} /></td>
        </tr>)}</tbody></table>{!detail.length && <p className="muted pad">該当なし</p>}</div></section>
    </>}
  </Page>;
}
