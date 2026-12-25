import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { calcProfit, costTerms, currentMonthJST, salesTerms, settle, todayJST, yen } from "../../shared/calc";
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

// 詳細の「経理の期限」と「メモ」（実績の欄は MonthlyDetail で自前に描く）
const DUE_GROUPS: FieldGroup[] = [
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
  ] },
];
const NOTE_GROUPS: FieldGroup[] = [{ title: "メモ", fields: [{ key: "notes", label: "メモ", type: "textarea" }] }];
/** 保存するときに見る項目（変わったものだけ送る） */
const SAVE_KEYS = ["work_hours", "sales_amount", "cost_amount", "support_fee", "extra_cost", ...DUE_GROUPS[0].fields.map((f) => f.key), "notes"];

/** 稼働時間から自動計算した値（上書きが無ければこれを使う） */
function autoValues(e: any) {
  return {
    sales_amount: settle(salesTerms(e), e.work_hours),
    cost_amount: settle(costTerms(e), e.work_hours),
    support_fee: e.deal_support_fee ?? 0,
  };
}

/** 月次の詳細：売上・原価・支援費は稼働時間から自動計算して入れておき、手で変えたときだけ上書きとして保存する */
function MonthlyDetail({ edit, setEdit, onSave }: { edit: any; setEdit: (v: any) => void; onSave: () => void }) {
  const can = useCan();
  const isManager = can("manager");
  const auto = autoValues(edit);
  const val = (k: "sales_amount" | "cost_amount" | "support_fee") => edit[k] ?? auto[k];
  const sales = val("sales_amount"), cost = val("cost_amount"), fee = val("support_fee");
  const p = calcProfit({ sales, cost, supportFee: fee, extraCost: edit.extra_cost || 0, salesOwnerId: edit.sales_owner_id, resourceOwnerId: edit.resource_owner_id, salesRate: 0, resourceRate: 0 });
  const settleNote = (fixed: number, lo: number | null, up: number | null, unit: number | null) =>
    fixed ? "精算：固定（単価のまま）" : lo && up ? `精算 ${lo}〜${up}h${unit ? `・${unit}分単位` : ""}` : "精算幅なし（単価のまま）";
  const money = (k: "sales_amount" | "cost_amount" | "support_fee", label: string, note: string) => {
    const manual = edit[k] != null;
    return <label>
      <span className="lbl">{label}{!isManager && <small>（マネージャー以上のみ変更可）</small>}</span>
      <input type="number" step={1} className="num" disabled={!isManager} value={val(k) ?? ""}
        onChange={(e) => setEdit({ ...edit, [k]: e.target.value === "" ? null : Number(e.target.value) })} />
      <small className="hint">{manual
        ? <>手入力の値です（自動計算なら {yen(auto[k])}）{isManager && <button type="button" className="sm ghost" onClick={() => setEdit({ ...edit, [k]: null })}>自動に戻す</button>}</>
        : <>自動計算：{note}</>}</small>
    </label>;
  };
  return <>
    <div className="preview-bar">
      <span>売上 {yen(sales)}</span><span>原価 {yen(cost)}</span><span>粗利 <b>{yen(p.grossProfit)}</b></span>
      <span>案件側粗利 {yen(p.salesSideProfit)}</span><span>要員側粗利 {yen(p.resourceSideProfit)}</span>
    </div>
    {!edit.can_edit && <p className="note">この案件は閲覧のみです。入力できるのは、案件を登録した人・案件担当・要員担当の人とマネージャー以上です。</p>}
    <fieldset disabled={!edit.can_edit} className="plain">
      <div className="field-form"><fieldset><legend>実績</legend>
        <p className="note">稼働時間を入れると、売上・要員原価が案件の精算条件で自動計算されます。金額を手で変えると、その値で上書きします（マネージャー以上）。</p>
        <div className="grid cols-3">
          <label><span className="lbl">稼働時間（h）</span>
            <input type="number" step="0.25" value={edit.work_hours ?? ""} onChange={(e) => setEdit({ ...edit, work_hours: e.target.value === "" ? null : Number(e.target.value) })} /></label>
          {money("sales_amount", "売上", `${yen(edit.price)}・${settleNote(edit.c_settle_fixed, edit.c_settle_lower, edit.c_settle_upper, edit.c_settle_unit)}`)}
          {money("cost_amount", "要員原価", `${yen(edit.cost)}・${settleNote(edit.r_settle_fixed, edit.r_settle_lower, edit.r_settle_upper, edit.r_settle_unit)}`)}
          {money("support_fee", "支援費", "案件の支援費")}
          <label><span className="lbl">追加原価{!isManager && <small>（マネージャー以上のみ変更可）</small>}</span>
            <input type="number" step={1} className="num" disabled={!isManager} value={edit.extra_cost ?? 0} onChange={(e) => setEdit({ ...edit, extra_cost: e.target.value === "" ? 0 : Number(e.target.value) })} /></label>
        </div>
      </fieldset></div>
      <FieldForm groups={DUE_GROUPS} value={edit} onChange={setEdit} />
      {(edit.submit_rules || edit.other_conditions) && <div className="field-form"><fieldset><legend>案件の提出ルール・条件</legend>
        <dl className="rules">
          {edit.submit_rules && <><dt>提出先・提出ルール</dt><dd className="pre">{edit.submit_rules}</dd></>}
          {edit.other_conditions && <><dt>条件・その他条件</dt><dd className="pre">{edit.other_conditions}</dd></>}
        </dl>
        <p className="muted small">変えるときは案件の編集画面（更新・条件・提出ルール）から。</p>
      </fieldset></div>}
      <FieldForm groups={NOTE_GROUPS} value={edit} onChange={setEdit} />
    </fieldset>
    <div className="form-foot"><button onClick={() => setEdit(null)}>閉じる</button>{edit.can_edit && <button className="primary" onClick={onSave}>保存</button>}</div>
  </>;
}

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
      <MonthlyDetail edit={edit} setEdit={setEdit} onSave={async () => {
        // 変えた項目だけ送る（ほかの人が同時に入れた値を上書きしない）
        const body: any = {};
        for (const k of SAVE_KEYS) if ((edit[k] ?? null) !== (edit._orig[k] ?? null)) body[k] = edit[k];
        // 手で入れた金額が自動計算と同じなら上書きにしない（稼働時間に合わせて変わるように）
        const auto = autoValues(edit);
        for (const k of ["sales_amount", "cost_amount", "support_fee"] as const) if (k in body && body[k] === auto[k] && edit._orig[k] == null) delete body[k];
        if (!Object.keys(body).length) return setEdit(null);
        if (await patch(edit.id, body, "保存しました")) setEdit(null);
      }} />
    </Modal>}
  </Page>;
}
