// インセンティブ：マネージャー以上が閲覧、経営メンバーが設定を変更
import { useEffect, useState } from "react";
import { api } from "../api";
import { addMonths, currentMonthJST, ROLE_LABEL, type Role } from "../../shared/calc";
import { attempt, Badge, Link, Loading, Money, Page, STATUS_LABEL, useApi, useLookups } from "../ui";

const pct = (v: number | null | undefined) => (v == null ? "" : String(Math.round(v * 10000) / 100));
const fromPct = (s: string) => (s.trim() === "" ? null : Number(s) / 100);
const showPct = (v: number | null | undefined) => (v == null ? "—" : `${pct(v)}%`);

function PctInput({ value, onChange, disabled, placeholder }: { value: number | null; onChange: (v: number | null) => void; disabled?: boolean; placeholder?: string }) {
  const [s, setS] = useState(pct(value));
  useEffect(() => setS(pct(value)), [value]);
  return <span className="suffix pct-input">
    <input type="number" step="0.1" min="0" max="100" value={s} disabled={disabled} placeholder={placeholder}
      onChange={(e) => setS(e.target.value)} onBlur={() => { const v = fromPct(s); if (v !== value) onChange(v); }} />%
  </span>;
}

export default function Incentives() {
  const [tab, setTab] = useState<"report" | "people" | "deals">("report");
  const cfg = useApi<any>("/incentives/config");
  return <Page title="インセンティブ" sub="案件側・要員側それぞれに粗利の半分を計上し、率を掛けて算出します。閲覧はマネージャー以上、設定の変更は経営メンバーのみ。">
    <div className="tabs">
      <button className={tab === "report" ? "on" : ""} onClick={() => setTab("report")}>集計</button>
      <button className={tab === "people" ? "on" : ""} onClick={() => setTab("people")}>個人ごとの率</button>
      <button className={tab === "deals" ? "on" : ""} onClick={() => setTab("deals")}>案件ごとの設定</button>
    </div>
    {!cfg.data ? <Loading error={cfg.error} /> :
      tab === "report" ? <Report canEdit={cfg.data.canEdit} /> :
      tab === "people" ? <People cfg={cfg.data} reload={cfg.reload} /> : <Deals cfg={cfg.data} reload={cfg.reload} />}
  </Page>;
}

/** 率の決まり方の説明 */
const RULE = <p className="note">適用される率：<b>案件ごとの上書き</b> → なければ <b>インセン担当の個人の率</b>（案件側・要員側で別） → なければ <b>全体の既定値</b>。</p>;

function People({ cfg, reload }: { cfg: any; reload: () => void }) {
  const edit = cfg.canEdit;
  const [defaults, setDefaults] = useState(cfg.defaults);
  const [rates, setRates] = useState<any[]>(cfg.users.map((u: any) => ({ id: u.id, sales: u.incentive_sales_rate, resource: u.incentive_resource_rate })));
  const [bulk, setBulk] = useState<{ sales: string; resource: string }>({ sales: "", resource: "" });
  useEffect(() => { setDefaults(cfg.defaults); setRates(cfg.users.map((u: any) => ({ id: u.id, sales: u.incentive_sales_rate, resource: u.incentive_resource_rate }))); }, [cfg]);
  const set = (id: number, k: "sales" | "resource", v: number | null) => setRates((rs) => rs.map((r) => (r.id === id ? { ...r, [k]: v } : r)));
  const dirty = JSON.stringify(rates) !== JSON.stringify(cfg.users.map((u: any) => ({ id: u.id, sales: u.incentive_sales_rate, resource: u.incentive_resource_rate })));
  const applyBulk = () => {
    const s = bulk.sales.trim() === "" ? undefined : fromPct(bulk.sales);
    const r = bulk.resource.trim() === "" ? undefined : fromPct(bulk.resource);
    if (s === undefined && r === undefined) return;
    setRates((rs) => rs.map((x) => ({ ...x, ...(s !== undefined ? { sales: s } : {}), ...(r !== undefined ? { resource: r } : {}) })));
  };
  return <>
    {RULE}
    <section className="card">
      <h2>全体の既定値</h2>
      <p className="note">個人の率が空欄の人に使われます。</p>
      <div className="filters">
        <label>案件側 <PctInput value={defaults.sales} disabled={!edit} onChange={(v) => setDefaults({ ...defaults, sales: v ?? 0 })} /></label>
        <label>要員側 <PctInput value={defaults.resource} disabled={!edit} onChange={(v) => setDefaults({ ...defaults, resource: v ?? 0 })} /></label>
        {edit && <button className="primary" onClick={async () => { if (await attempt(() => api.put("/incentives/defaults", defaults), "既定値を保存しました")) reload(); }}>保存</button>}
      </div>
    </section>
    <section className="card">
      <div className="row-head"><h2>個人ごとの率</h2>
        {edit && <button className="primary" disabled={!dirty} onClick={async () => { if (await attempt(() => api.put("/incentives/users", { rates }), "個人の率を保存しました")) reload(); }}>保存</button>}</div>
      {edit && <div className="bulk-bar">
        <b>一斉設定</b>
        <label>案件側 <span className="suffix pct-input"><input type="number" step="0.1" value={bulk.sales} placeholder="変更しない" onChange={(e) => setBulk({ ...bulk, sales: e.target.value })} />%</span></label>
        <label>要員側 <span className="suffix pct-input"><input type="number" step="0.1" value={bulk.resource} placeholder="変更しない" onChange={(e) => setBulk({ ...bulk, resource: e.target.value })} />%</span></label>
        <button onClick={applyBulk}>全員に反映</button>
        <span className="muted small">反映後に「保存」を押すと確定します</span>
      </div>}
      <table>
        <thead><tr><th>担当</th><th>権限</th><th>案件側の率</th><th>要員側の率</th></tr></thead>
        <tbody>{cfg.users.map((u: any) => {
          const r = rates.find((x) => x.id === u.id) ?? {};
          return <tr key={u.id} className={u.active ? "" : "muted"}>
            <td>{u.name}{!u.active && "（無効）"}</td><td>{ROLE_LABEL[u.role as Role]}</td>
            <td><PctInput value={r.sales ?? null} disabled={!edit} placeholder={`既定 ${pct(cfg.defaults.sales)}`} onChange={(v) => set(u.id, "sales", v)} /></td>
            <td><PctInput value={r.resource ?? null} disabled={!edit} placeholder={`既定 ${pct(cfg.defaults.resource)}`} onChange={(v) => set(u.id, "resource", v)} /></td>
          </tr>;
        })}</tbody>
      </table>
    </section>
  </>;
}

function Deals({ cfg, reload }: { cfg: any; reload: () => void }) {
  const edit = cfg.canEdit;
  const lk = useLookups();
  const [status, setStatus] = useState("active");
  const userRate = (id: number | null, side: "sales" | "resource") => {
    const u = cfg.users.find((x: any) => x.id === id);
    const v = u ? (side === "sales" ? u.incentive_sales_rate : u.incentive_resource_rate) : null;
    return v ?? cfg.defaults[side];
  };
  const save = async (id: number, body: any) => { if (await attempt(() => api.put(`/incentives/deals/${id}`, body), "保存しました")) reload(); };
  const UserSel = ({ value, fallback, onChange }: { value: number | null; fallback: number | null; onChange: (v: number | null) => void }) =>
    <select value={value ?? ""} disabled={!edit} onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)}>
      <option value="">担当と同じ（{lk.users.find((u) => u.id === fallback)?.name ?? "未割当"}）</option>
      {lk.users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
    </select>;
  const rows = cfg.deals.filter((d: any) => !status || d.status === status);
  return <>
    {RULE}
    <div className="filters"><select value={status} onChange={(e) => setStatus(e.target.value)}><option value="">すべての案件</option><option value="active">稼働中</option><option value="planned">予定</option><option value="ended">終了</option></select>
      <span className="muted small">率の欄が空欄なら個人の率（薄い文字）が使われます。</span></div>
    <div className="table-wrap"><table>
      <thead><tr><th>案件</th><th className="r">月額粗利</th><th>案件側インセン担当</th><th>案件側の率</th><th>要員側インセン担当</th><th>要員側の率</th><th>報酬支払月</th></tr></thead>
      <tbody>{rows.map((d: any) => {
        const so = d.sales_incentive_owner_id ?? d.sales_owner_id, ro = d.resource_incentive_owner_id ?? d.resource_owner_id;
        return <tr key={d.id}>
          <td><Badge kind={d.status}>{STATUS_LABEL[d.status]}</Badge> <Link to={`/deals/${d.id}`}>{d.project_name}</Link><br /><small className="muted">{d.client_name}／{d.engineer_name}</small></td>
          <td className="r"><Money v={d.gross_profit} sign /></td>
          <td><UserSel value={d.sales_incentive_owner_id} fallback={d.sales_owner_id} onChange={(v) => save(d.id, { sales_incentive_owner_id: v })} /></td>
          <td><PctInput value={d.sales_incentive_rate_override} disabled={!edit} placeholder={pct(userRate(so, "sales"))} onChange={(v) => save(d.id, { sales_incentive_rate_override: v })} /></td>
          <td><UserSel value={d.resource_incentive_owner_id} fallback={d.resource_owner_id} onChange={(v) => save(d.id, { resource_incentive_owner_id: v })} /></td>
          <td><PctInput value={d.resource_incentive_rate_override} disabled={!edit} placeholder={pct(userRate(ro, "resource"))} onChange={(v) => save(d.id, { resource_incentive_rate_override: v })} /></td>
          <td><select value={d.incentive_pay_lag} disabled={!edit} onChange={(e) => save(d.id, { incentive_pay_lag: Number(e.target.value) })}>
            {[0, 1, 2, 3].map((n) => <option key={n} value={n}>{["対象月", "翌月", "翌々月", "3ヶ月後"][n]}</option>)}</select></td>
        </tr>;
      })}</tbody>
    </table>{!rows.length && <p className="muted pad">該当なし</p>}</div>
  </>;
}

function Report({ canEdit }: { canEdit: boolean }) {
  const [from, setFrom] = useState(addMonths(currentMonthJST(), -5));
  const [to, setTo] = useState(currentMonthJST());
  const [basis, setBasis] = useState("pay");
  const [who, setWho] = useState<string>("");
  const { data, error, reload } = useApi<any>(`/incentives/report?from=${from}&to=${to}&basis=${basis}`);
  const lines: any[] = data?.lines ?? [];
  const months = [...new Set(lines.map((l) => l.month))].sort();
  const people = new Map<string, string>();
  lines.forEach((l) => people.set(String(l.incentive_user_id ?? "none"), l.incentive_user_name));
  const cell = (uid: string, m: string) => lines.filter((l) => String(l.incentive_user_id ?? "none") === uid && l.month === m).reduce((a, l) => a + l.incentive, 0);
  const detail = lines.filter((l) => !who || String(l.incentive_user_id ?? "none") === who);
  const csv = () => {
    const head = ["支払月", "対象月", "案件会社", "案件", "要員", "側", "粗利担当", "全体粗利", "配分粗利", "インセン担当", "率", "インセン"];
    const body = detail.map((l) => [l.month, l.target_month, l.client_name, l.project_name, l.engineer_name, l.side, l.user_name, l.gross, l.profit, l.incentive_user_name, l.rate, l.incentive]);
    const text = "﻿" + [head, ...body].map((r) => r.map((v) => `"${String(v ?? "").replace(/"/g, '""')}"`).join(",")).join("\r\n");
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([text], { type: "text/csv" })); a.download = `incentive-${from}-${to}.csv`; a.click();
  };
  return <>
    <div className="filters">
      <label>期間 <input type="month" value={from} onChange={(e) => setFrom(e.target.value)} /> 〜 <input type="month" value={to} onChange={(e) => setTo(e.target.value)} /></label>
      <select value={basis} onChange={(e) => setBasis(e.target.value)}><option value="pay">報酬支払月で集計</option><option value="target">対象月（稼働月）で集計</option></select>
      <select value={who} onChange={(e) => setWho(e.target.value)}><option value="">全員の明細</option>{[...people].map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select>
      <button onClick={csv} disabled={!detail.length}>CSV</button>
    </div>
    {!data ? <Loading error={error} /> : <>
      <section className="card"><h2>インセン担当 × 月（{basis === "pay" ? "報酬支払月" : "対象月"}）</h2>
        <div className="table-wrap"><table>
          <thead><tr><th>担当</th>{months.map((m) => <th key={m} className="r">{m}</th>)}<th className="r">合計</th></tr></thead>
          <tbody>{[...people].map(([k, n]) => <tr key={k}><td>{n}</td>
            {months.map((m) => <td key={m} className="r"><Money v={cell(k, m)} /></td>)}
            <td className="r b"><Money v={months.reduce((a, m) => a + cell(k, m), 0)} /></td></tr>)}</tbody>
        </table>{!people.size && <p className="muted pad">この期間の月次データはありません。</p>}</div>
      </section>
      <section className="card"><h2>明細</h2><div className="table-wrap"><table>
        <thead><tr><th>報酬支払月</th><th>対象月</th><th>案件</th><th>要員</th><th>側</th><th>粗利担当</th><th className="r">全体粗利</th><th className="r">配分粗利</th><th>インセン担当</th><th className="r">率</th><th className="r">インセン</th></tr></thead>
        <tbody>{detail.map((l, i) => <tr key={i}>
          <td>{canEdit ? <input type="month" className="w-month" defaultValue={l.pay_month ?? ""} key={`${l.monthly_id}-${l.pay_month}`}
            onBlur={async (e) => { if (e.target.value !== (l.pay_month ?? "")) { if (await attempt(() => api.patch(`/incentives/monthly/${l.monthly_id}`, { incentive_pay_month: e.target.value || null }), "報酬支払月を変更しました")) reload(); } }} />
            : l.pay_month ?? l.target_month}</td>
          <td>{l.target_month}</td><td><Link to={`/deals/${l.deal_id}`}>{l.project_name}</Link><br /><small className="muted">{l.client_name}</small></td><td>{l.engineer_name}</td>
          <td>{l.side}</td><td>{l.user_name}</td><td className="r"><Money v={l.gross} sign /></td><td className="r"><Money v={l.profit} sign /></td><td>{l.incentive_user_name}</td>
          <td className="r">{showPct(l.rate)}</td><td className="r b"><Money v={l.incentive} /></td>
        </tr>)}</tbody></table>{!detail.length && <p className="muted pad">該当なし</p>}</div></section>
    </>}
  </>;
}
