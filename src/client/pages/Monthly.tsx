import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { currentMonthJST, todayJST, yen } from "../../shared/calc";
import { attempt, FieldForm, Link, Loading, Modal, Money, MonthPicker, Page, navigate, useApi, useCan, useLocation, type FieldGroup } from "../ui";

/** 完了チェック（チェックで今日の日付が入る）＋期限表示 */
export function DoneCell({ done: saved, due, dueTime, onChange, na, disabled }: { done: string | null; due: string | null; dueTime?: string | null; onChange: (v: string | null) => void; na?: boolean; disabled?: boolean }) {
  const [done, setDone] = useState(saved);
  useEffect(() => setDone(saved), [saved]);
  if (na) return <span className="muted small">不要</span>;
  const today = todayJST();
  const nowTime = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(11, 16);
  const cls = done ? "done" : due && (due < today || (due === today && dueTime && nowTime >= dueTime)) ? "overdue" : due === today ? "today" : "";
  return <label className={`done-cell ${cls}`} title={due ? `期限 ${due}${dueTime ? " " + dueTime : ""}` : ""}>
    <input type="checkbox" checked={!!done} disabled={disabled} onChange={(e) => {
      // 一度付けたチェックを外すときは確認する（記録した日付が消えるため）
      if (!e.target.checked && !confirm(`チェックを外しますか？\n記録した日付（${done}）が消えます。`)) return;
      const v = e.target.checked ? today : null; setDone(v); onChange(v);
    }} />
    <span>{done ? done.slice(5) : due ? `〜${due.slice(5)}${dueTime ? " " + dueTime : ""}` : ""}</span>
  </label>;
}

const EDIT_GROUPS: FieldGroup[] = [
  { title: "実績", fields: [
    { key: "work_hours", label: "稼働時間", type: "number" },
    { key: "sales_amount", label: "売上（上書き）", type: "yen", minRole: "manager", hint: "空欄なら単価と精算幅から自動計算" },
    { key: "cost_amount", label: "要員原価（上書き）", type: "yen", minRole: "manager", hint: "空欄なら自動計算" },
    { key: "support_fee", label: "支援費（上書き）", type: "yen", minRole: "manager", hint: "空欄なら案件の支援費" },
    { key: "extra_cost", label: "追加原価", type: "yen", minRole: "manager" },
  ] },
  { title: "経理の期限（受領・送付の済みは一覧のチェックで記録します）", fields: [
    { key: "report_received_due", label: "報告書受領期限", type: "date" },
    { key: "report_received_due_time", label: "報告書受領期限（時刻）", type: "time" },
    { key: "report_sent_due", label: "報告書送付期限", type: "date" },
    { key: "report_sent_due_time", label: "報告書送付期限（時刻）", type: "time" },
    { key: "bp_invoice_due", label: "BP請求書受領期限", type: "date" },
    { key: "bp_invoice_due_time", label: "BP請求書受領期限（時刻）", type: "time" },
    { key: "client_invoice_due", label: "顧客請求書 発行・送付期限", type: "date" },
    { key: "client_invoice_due_time", label: "顧客請求書 期限（時刻）", type: "time" },
    { key: "confirmed", label: "入力確認済み", type: "checkbox" },
    { key: "notes", label: "メモ", type: "textarea" },
  ] },
];

export default function Monthly() {
  const { query } = useLocation();
  const [month, setMonth] = useState(query.get("month") || currentMonthJST());
  const { data, error, reload, setData } = useApi<any>(`/monthly?month=${month}`);
  const [edit, setEdit] = useState<any>(null);
  const pending = useRef(new Set<Promise<unknown>>());
  const [onlyOpen, setOnlyOpen] = useState(false);
  const can = useCan();
  useEffect(() => { if (data && location.hash) document.querySelector(location.hash)?.scrollIntoView({ block: "center" }); }, [data]);
  const changeMonth = (m: string) => { setMonth(m); navigate(`/monthly?month=${m}`, true); };

  const patch = async (id: number, body: Record<string, unknown>, msg?: string) => {
    const p = attempt(() => api.patch(`/monthly/${id}`, body), msg);
    pending.current.add(p);
    const row = await p;
    pending.current.delete(p);
    if (row) setData((d: any) => ({ ...d, rows: d.rows.map((r: any) => (r.id === id ? row : r)) }));
    return row;
  };
  // 詳細：保存中の入力（稼働時間など）が終わってから、最新の内容で開く
  const openDetail = async (id: number) => {
    await Promise.all([...pending.current]);
    setData((d: any) => { const row = d.rows.find((r: any) => r.id === id); if (row) setEdit({ ...row, _orig: row }); return d; });
  };
  const saveHours = (r: any, el: HTMLInputElement) => {
    const v = el.value === "" ? null : Number(el.value);
    if (v !== r.work_hours) patch(r.id, { work_hours: v }, "稼働時間を保存しました");
  };
  const rows = data ? data.rows.filter((r: any) => !onlyOpen || r.open_tasks.length) : [];
  const sum = (f: (r: any) => number) => rows.reduce((a: number, r: any) => a + f(r), 0);

  return <Page title="月次・経理" sub="稼働時間・書類の受領/送付・請求を月ごとに管理します。チェックを入れると今日の日付が入ります。入力した内容は保存され、全員に共有されます（入力できるのは担当者・登録者とマネージャー以上）。"
    actions={<>
      <MonthPicker value={month} onChange={changeMonth} />
      <button onClick={() => attempt(() => api.post("/monthly/ensure", { month }), "稼働中の案件から月次行を作成しました").then(reload)}>月次行を作成</button>
      <a className="btn" href={`/api/monthly/export?month=${month}`}>CSV</a>
    </>}>
    {!data ? <Loading error={error} /> : <>
      <div className="filters"><label className="check"><input type="checkbox" checked={onlyOpen} onChange={(e) => setOnlyOpen(e.target.checked)} />未対応がある行だけ</label>
        <span className="muted">{rows.length}件 ／ 配分整合：{data.summary.consistent ? "OK" : <span className="error-text">不一致</span>}</span></div>
      <div className="table-wrap"><table className="monthly">
        <thead><tr>
          <th>案件会社／案件名</th><th>要員（所属）</th><th>担当 案件/要員</th><th className="r">稼働h</th>
          <th className="r">売上</th><th className="r">原価</th><th className="r">支援費等</th><th className="r">粗利</th>
          <th className="r">案件側粗利</th><th className="r">要員側粗利</th>
          <th>報告書受領</th><th>報告書送付</th><th>BP請求受領</th><th>請求書送付</th><th>確認</th><th>未対応</th><th></th>
        </tr></thead>
        <tbody>{rows.map((r: any) => <tr key={r.id} id={`m${r.id}`} className={r.open_tasks.length ? "" : "complete"}>
          <td><small className="muted">{r.client_name}</small><br /><Link to={`/deals/${r.deal_id}`}>{r.project_name}</Link></td>
          <td>{r.engineer_name}<br /><small className="muted">{r.bp_name ?? "自社"}</small></td>
          <td className="small">{r.sales_owner_name ?? "—"}<br />{r.resource_owner_name ?? "—"}</td>
          <td className="r">{r.can_edit
            ? <input className="hours" type="number" step="0.25" defaultValue={r.work_hours ?? ""} key={`h${r.id}${r.work_hours}`}
                onBlur={(e) => saveHours(r, e.target)} onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }} />
            : <span title="担当者・登録者とマネージャー以上が入力できます">{r.work_hours ?? <span className="muted">—</span>}</span>}</td>
          <td className="r"><Money v={r.calc_sales} />{r.sales_amount != null && <sup title="手入力">*</sup>}</td>
          <td className="r"><Money v={r.calc_cost} />{r.cost_amount != null && <sup title="手入力">*</sup>}</td>
          <td className="r"><Money v={r.calc_support_fee + (r.extra_cost || 0)} /></td>
          <td className="r b"><Money v={r.profit.grossProfit} sign /></td>
          <td className="r"><Money v={r.profit.salesSideProfit} sign /></td><td className="r"><Money v={r.profit.resourceSideProfit} sign /></td>
          <td><DoneCell done={r.report_received_at} due={r.report_received_due} dueTime={r.report_received_due_time} disabled={!r.can_edit} onChange={(v) => patch(r.id, { report_received_at: v })} /></td>
          <td><DoneCell na={!r.report_send_required} done={r.report_sent_at} due={r.report_sent_due} dueTime={r.report_sent_due_time} disabled={!r.can_edit} onChange={(v) => patch(r.id, { report_sent_at: v })} /></td>
          <td><DoneCell na={!r.bp_name} done={r.bp_invoice_received_at} due={r.bp_invoice_due} dueTime={r.bp_invoice_due_time} disabled={!r.can_edit} onChange={(v) => patch(r.id, { bp_invoice_received_at: v })} /></td>
          <td>{r.invoice_id && can("manager") ? <Link to={`/invoices/${r.invoice_id}`}>{r.client_invoice_sent_at ? `送付 ${r.client_invoice_sent_at.slice(5)}` : "請求書あり"}</Link>
            : <DoneCell done={r.client_invoice_sent_at} due={r.client_invoice_due} dueTime={r.client_invoice_due_time} disabled={!r.can_edit} onChange={(v) => patch(r.id, { client_invoice_sent_at: v })} />}</td>
          <td><input type="checkbox" checked={!!r.confirmed} disabled={!r.can_edit} onChange={(e) => {
            if (!e.target.checked && !confirm("「確認」のチェックを外しますか？")) return;
            patch(r.id, { confirmed: e.target.checked });
          }} aria-label="入力確認" /></td>
          <td className="small">{r.open_tasks.length ? <span className="error-text" title={r.open_tasks.join("・")}>{r.open_tasks.length}件</span> : "—"}</td>
          <td><button className="sm" onClick={() => openDetail(r.id)}>詳細</button></td>
        </tr>)}</tbody>
        <tfoot><tr><td colSpan={4}>合計</td><td className="r"><Money v={sum((r) => r.calc_sales)} /></td><td className="r"><Money v={sum((r) => r.calc_cost)} /></td>
          <td className="r"><Money v={sum((r) => r.calc_support_fee + (r.extra_cost || 0))} /></td><td className="r b"><Money v={sum((r) => r.profit.grossProfit)} /></td>
          <td className="r"><Money v={sum((r) => r.profit.salesSideProfit)} /></td><td className="r"><Money v={sum((r) => r.profit.resourceSideProfit)} /></td><td colSpan={7} /></tr></tfoot>
      </table>{!data.rows.length && <p className="muted pad">この月の月次行はまだありません。「月次行を作成」を押すと、稼働中の案件から作成します（毎日の自動処理でも作成されます）。</p>}</div>
    </>}
    {edit && <Modal title={`${edit.project_name}／${edit.engineer_name ?? ""}（${edit.month}）`} onClose={() => setEdit(null)} wide>
      <div className="preview-bar">
        <span>売上 {yen(edit.calc_sales)}</span><span>原価 {yen(edit.calc_cost)}</span><span>粗利 {yen(edit.profit.grossProfit)}</span>
        <span>案件側粗利 {yen(edit.profit.salesSideProfit)}</span><span>要員側粗利 {yen(edit.profit.resourceSideProfit)}</span>
      </div>
      {!edit.can_edit && <p className="note">この案件は閲覧のみです。入力できるのは、案件を登録した人・案件担当・要員担当の人とマネージャー以上です。</p>}
      <fieldset disabled={!edit.can_edit} className="plain"><FieldForm groups={EDIT_GROUPS} value={edit} onChange={setEdit} /></fieldset>
      <div className="form-foot"><button onClick={() => setEdit(null)}>閉じる</button>{edit.can_edit && <button className="primary" onClick={async () => {
        // 変えた項目だけ送る（ほかの人が同時に入れた値を上書きしない）
        const body: any = {};
        for (const g of EDIT_GROUPS) for (const f of g.fields) if ((edit[f.key] ?? null) !== (edit._orig[f.key] ?? null)) body[f.key] = edit[f.key];
        if (!Object.keys(body).length) return setEdit(null);
        if (await patch(edit.id, body, "保存しました")) setEdit(null);
      }}>保存</button>}</div>
    </Modal>}
  </Page>;
}
