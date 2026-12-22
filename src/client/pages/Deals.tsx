import { useEffect, useState } from "react";
import { api } from "../api";
import { calcProfit, nextRenewal, yen } from "../../shared/calc";
import { DEAL_GROUPS } from "../fields";
import { attempt, Badge, FieldForm, Link, Loading, Money, Page, STATUS_LABEL, navigate, useApi, toast, useCan, useLocation, useLookups, useMe } from "../ui";
import { CompanyDocMarks, DocMark, DocumentList, UploadButton } from "./Documents";

const DUE_ROWS: [string, string][] = [
  ["report_received", "報告書の受領"], ["report_sent", "報告書の送付"], ["bp_invoice", "BP請求書の受領"], ["client_invoice", "請求書の送付"],
];

/** 編集・入力できるか：マネージャー以上は全案件、メンバーは自分が担当の案件だけ */
export function canEditDeal(me: { id: number; role: string }, d: { sales_owner_id?: number | null; resource_owner_id?: number | null }) {
  return me.role !== "member" || d.sales_owner_id === me.id || d.resource_owner_id === me.id;
}

/** 複製：確認のあと、中身を写した登録画面を開く（保存するまで登録しない） */
export function duplicateDeal(d: { id: number; project_name: string }) {
  if (!confirm(`「${d.project_name}」を複製しますか？\n中身を写した入力画面を開きます。「保存」を押すまで登録されません。`)) return;
  navigate(`/deals/new?from=${d.id}`);
}

/** 削除（一覧・詳細で共通）。成功したら true */
export async function deleteDeal(d: { id: number; project_name: string }) {
  if (!confirm(`「${d.project_name}」と、その月次・フォローの記録を削除します。\n削除から30日以内なら「削除した案件」から復元できます。よろしいですか？`)) return false;
  return !!(await attempt(() => api.del(`/deals/${d.id}`), "削除しました（30日以内なら「削除した案件」から復元できます）"));
}

/** 注文書・個別契約書が足りない（終了した案件は対象外） */
const lacksOrder = (d: any) => d.status !== "ended" && (!d.client_order_doc || (!!d.resource_order_required && !d.resource_order_doc));
/** 「種類|日付|有効期限」→「注文書 2026-09-01（〜2027-03-31まで有効）」 */
const docTitle = (x: string | null) => {
  if (!x) return "";
  const [t, date, to] = x.split("|");
  return `${t}${date ? ` ${date}` : ""}${to ? `（${to}まで有効）` : ""}`;
};

/** 案件側・要員側の注文書／個別契約書のマーク */
function OrderMarks({ d }: { d: any }) {
  return <span className="doc-marks">
    <span>案件側 <DocMark ok={!!d.client_order_doc} okText="" ngText="" title={d.client_order_doc ? docTitle(d.client_order_doc) : "案件側の注文書・個別契約書がありません"} /></span>
    <span>要員側 <DocMark ok={!!d.resource_order_doc} okText="" ngText="" notNeeded={!d.resource_order_required && !d.resource_order_doc} title={d.resource_order_doc ? docTitle(d.resource_order_doc) : d.resource_order_required ? "要員側の注文書・個別契約書がありません" : "自社の要員のため不要"} /></span>
  </span>;
}

/** 複製のときに写さない項目 */
const NOT_COPIED = ["id", "code", "source_ref", "created_by", "created_at", "updated_at"];

export function DealList() {
  const { query } = useLocation();
  const [q, setQ] = useState(query.get("q") ?? "");
  const [status, setStatus] = useState("active");
  const [owner, setOwner] = useState("");
  const [lacking, setLacking] = useState(false);
  const lk = useLookups();
  const { data, error, reload } = useApi<any[]>(`/deals?status=${status}&owner=${owner}&q=${encodeURIComponent(q)}`);
  const me = useMe();
  const can = useCan();
  return <Page title="案件一覧" sub="1行＝1要員×1案件（アサイン）" actions={<><Link to="/deals/trash" className="btn">削除した案件</Link><Link to="/deals/new" className="btn primary">＋案件</Link></>}>
    {me.role === "member" && <p className="note">案件はすべて見られます。編集・複製・月次の入力ができるのは自分が「案件担当（自社）」か「要員担当（自社）」の案件、削除できるのは自分が登録した案件だけです。</p>}
    <div className="filters">
      <input placeholder="案件名・会社・要員・管理IDで検索" value={q} onChange={(e) => setQ(e.target.value)} />
      <select value={status} onChange={(e) => setStatus(e.target.value)}><option value="">すべて</option><option value="planned">予定</option><option value="active">稼働中</option><option value="ended">終了</option></select>
      <select value={owner} onChange={(e) => setOwner(e.target.value)}><option value="">担当：全員</option>{lk.users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select>
      <label className="check"><input type="checkbox" checked={lacking} onChange={(e) => setLacking(e.target.checked)} /> 注文書・個別契約書が無い案件だけ</label>
    </div>
    {!data ? <Loading error={error} /> : <div className="table-wrap"><table className="list">
      <thead><tr><th>状態</th><th>案件会社</th><th>案件名</th><th>要員（所属）</th><th>案件担当</th><th>要員担当</th><th className="r">売上</th><th className="r">原価</th><th className="r">粗利</th><th>次回更新日</th><th>更新対応</th><th title="注文書か個別契約書（案件側＝受注・要員側＝委託）">注文書・個別契約</th><th></th></tr></thead>
      <tbody>{data.filter((d) => !lacking || lacksOrder(d)).map((d) => {
        const nr = nextRenewal(d.client_contract_end, d.resource_contract_end);
        return <tr key={d.id} onClick={() => navigate(`/deals/${d.id}`)} className="clickable">
          <td><Badge kind={d.status}>{STATUS_LABEL[d.status]}</Badge></td>
          <td>{d.client_name}</td><td><Link to={`/deals/${d.id}`}>{d.project_name}</Link>{d.code && <small className="muted"> {d.code}</small>}</td>
          <td>{d.engineer_name}<small className="muted">（{d.bp_name ?? "自社"}）</small></td>
          <td>{d.sales_owner_name ?? <span className="error-text">未割当</span>}</td><td>{d.resource_owner_name ?? <span className="error-text">未割当</span>}</td>
          <td className="r"><Money v={d.price} /></td><td className="r"><Money v={d.cost} /></td><td className="r b"><Money v={d.gross_profit} sign /></td>
          <td>{nr ?? ""}</td><td>{d.renewal_status}</td>
          <td className="nowrap small">{d.status === "ended" ? <span className="muted">—</span> : <OrderMarks d={d} />}</td>
          <td className="nowrap" onClick={(e) => e.stopPropagation()}>
            {canEditDeal(me, d) && <button className="sm ghost" onClick={() => duplicateDeal(d)}>複製</button>}
            {(can("manager") || d.created_by === me.id)
              ? <button className="sm ghost danger" onClick={async () => { if (await deleteDeal(d)) reload(); }}>削除</button>
              : <button className="sm ghost" disabled title="メンバーは自分が登録した案件だけ削除できます">削除</button>}
          </td>
        </tr>;
      })}</tbody>
    </table>{data.length === 0 && <p className="muted pad">該当する案件はありません。</p>}</div>}
  </Page>;
}

export function DealEdit({ id }: { id?: number }) {
  const me = useMe();
  const { query } = useLocation();
  const from = !id ? Number(query.get("from")) || null : null;
  const { data, error } = useApi<any>(id ? `/deals/${id}` : from ? `/deals/${from}` : null);
  const [v, setV] = useState<Record<string, any> | null>(id || from ? null : { status: "active", renewal_status: "未確認", client_pay_month_offset: 1, client_pay_day: 31, resource_pay_month_offset: 1, resource_pay_day: 31, support_fee_pay_offset: 1, support_fee_pay_dom: 31, price: 0, cost: 0, support_fee: 0, resource_company_id: null, sales_owner_id: me.role === "member" ? me.id : null });
  const lk = useLookups();
  useEffect(() => {
    if (!data) return;
    if (!from) { setV({ ...data.deal }); return; }
    const copy: Record<string, any> = { ...data.deal, project_name: `${data.deal.project_name}（複製）` };
    for (const k of NOT_COPIED) delete copy[k];
    setV(copy);
  }, [data, from]);
  // 既存案件：要員から要員会社を割り出す（一度だけ）
  useEffect(() => {
    if (!v || "resource_company_id" in v || !lk.engineers.length) return;
    const eng = lk.engineers.find((e) => e.id === v.engineer_id);
    setV({ ...v, resource_company_id: eng ? eng.company_id ?? null : null });
  }, [v, lk.engineers]);
  if (!v) return <Page title="案件の編集"><Loading error={error} /></Page>;
  if (from && data && !canEditDeal(me, data.deal)) return <Page title="案件の複製"><p className="note">この案件は複製できません。複製できるのは案件担当・要員担当の人とマネージャー以上です。</p><p><Link to={`/deals/${from}`}>案件の画面に戻る</Link></p></Page>;
  if (id && data && !canEditDeal(me, data.deal)) return <Page title="案件の編集"><p className="note">この案件は閲覧のみです。編集できるのは案件担当・要員担当の人とマネージャー以上です。</p><p><Link to={`/deals/${id}`}>案件の画面に戻る</Link></p></Page>;
  const p = calcProfit({ sales: v.price || 0, cost: v.cost || 0, supportFee: v.support_fee || 0, extraCost: 0, salesOwnerId: v.sales_owner_id, resourceOwnerId: v.resource_owner_id, salesRate: 0, resourceRate: 0 });
  const save = async () => {
    const r = await attempt(() => id ? api.put(`/deals/${id}`, v) : api.post("/deals", from ? { ...v, copy_from: from } : v), "保存しました");
    if (r) navigate("/deals");
  };
  const eng = lk.engineers.find((e) => e.id === v.engineer_id);
  return <Page title={id ? "案件の編集" : from ? "案件の複製" : "案件の登録"} actions={<><button onClick={() => history.back()}>戻る</button><button className="primary" onClick={save}>保存</button></>}>
    {from && <p className="note">「{data?.deal.project_name}」の中身を写しました。まだ登録されていません。内容を直して「保存」を押すと、新しい案件として登録されます（管理IDは空にしています）。</p>}
    <div className="preview-bar">
      <span>要員所属：<b>{eng ? eng.company_name ?? "自社" : "—"}</b></span>
      <span>粗利：<b>{yen(p.grossProfit)}</b></span>
      <span>案件側粗利：{yen(p.salesSideProfit)}</span>
      <span>要員側粗利：{yen(p.resourceSideProfit)}</span>
      <span>次回更新日：{nextRenewal(v.client_contract_end, v.resource_contract_end) ?? "—"}</span>
    </div>
    <FieldForm groups={DEAL_GROUPS} value={v} onChange={setV} />
    <div className="form-foot"><button className="primary" onClick={save}>保存</button></div>
  </Page>;
}

export function DealDetail({ id }: { id: number }) {
  const me = useMe();
  const { data, error, reload } = useApi<any>(`/deals/${id}`);
  const can = useCan();
  const lk = useLookups();
  const [tab, setTab] = useState("monthly");
  if (!data) return <Page title="案件"><Loading error={error} /></Page>;
  const d = data.deal;
  const ct = data.contracts ?? {};
  const eng = lk.engineers.find((e) => e.id === d.engineer_id);
  const client = lk.companies.find((c) => c.id === d.client_company_id);
  const u = (x: number | null) => lk.users.find((y) => y.id === x)?.name ?? "未割当";
  const p = calcProfit({ sales: d.price, cost: d.cost, supportFee: d.support_fee, extraCost: 0, salesOwnerId: d.sales_owner_id, resourceOwnerId: d.resource_owner_id, salesRate: 0, resourceRate: 0 });
  const canDelete = can("manager") || d.created_by === me.id;
  const canEdit = canEditDeal(me, d);
  const viewOnly = "担当者（案件担当・要員担当）とマネージャー以上だけが操作できます";
  const dueRule = (x: any, k: string) => {
    const off = x[`due_${k}_offset`], day = x[`due_${k}_day`], time = x[`due_${k}_time`];
    if (off == null && day == null && !time) return <span className="muted">既定（設定どおり）</span>;
    const o = off == null ? "翌月" : (["当月", "翌月", "翌々月", "3ヶ月後"][off] ?? `${off}ヶ月後`);
    const dd = day == null ? "既定の日" : day >= 31 ? "末日" : `${day}日`;
    return `${o} ${dd}${time ? ` ${time}まで` : ""}`;
  };
  const site = (off: number, day: number) => `${["当月", "翌月", "翌々月", "3ヶ月後"][off] ?? `${off}ヶ月後`} ${day >= 31 ? "末日" : `${day}日`}`;
  return <Page title={d.project_name} sub={<><Badge kind={d.status}>{STATUS_LABEL[d.status]}</Badge> {client?.name} ／ {eng?.name}（{eng?.company_name ?? "自社"}） {d.code && `／ ${d.code}`}</>}
    actions={<>
      <Link to="/deals" className="btn">← 案件一覧に戻る</Link>
      {canEdit ? <>
        <Link to={`/deals/${id}/edit`} className="btn primary">編集</Link>
        <button onClick={() => duplicateDeal(d)}>複製</button>
      </> : <>
        <button className="primary" disabled title={viewOnly}>編集（担当者のみ）</button>
        <button disabled title={viewOnly}>複製（担当者のみ）</button>
      </>}
      {canDelete
        ? <button className="danger" onClick={async () => { if (await deleteDeal(d)) navigate("/deals"); }}>削除</button>
        : <button className="danger" disabled title="メンバーは自分が登録した案件だけ削除できます">削除（自分が登録した案件のみ）</button>}
    </>}>
    <div className="summary-grid">
      <div className="card"><h3>担当</h3><dl>
        <dt>案件担当（自社）</dt><dd>{u(d.sales_owner_id)}</dd><dt>要員担当（自社）</dt><dd>{u(d.resource_owner_id)}</dd>
        <dt>案件担当者（先方）</dt><dd>{d.client_contact}</dd><dt>要員担当者（BP）</dt><dd>{d.resource_contact}</dd>
        <dt>商流</dt><dd>{d.commercial_flow}</dd></dl></div>
      <div className="card"><h3>金額（月額）</h3><dl>
        <dt>売上</dt><dd><Money v={d.price} /></dd><dt>要員原価</dt><dd><Money v={d.cost} /></dd>
        <dt>支援費</dt><dd><Money v={d.support_fee} />{d.support_fee_payee && `（${d.support_fee_payee}）`}</dd>
        {d.support_fee > 0 && <><dt>支援費 支払い</dt><dd>{site(d.support_fee_pay_offset, d.support_fee_pay_dom)}</dd></>}
        <dt>粗利</dt><dd className="b"><Money v={p.grossProfit} sign /></dd>
        <dt>案件側 粗利</dt><dd>{yen(p.salesSideProfit)}（{u(d.sales_owner_id)}）</dd>
        <dt>要員側 粗利</dt><dd>{yen(p.resourceSideProfit)}（{u(d.resource_owner_id)}）</dd></dl></div>
      <div className="card"><h3>契約</h3><dl>
        <dt>案件側</dt><dd>{d.client_contract_start ?? "?"} 〜 {d.client_contract_end ?? "?"}</dd>
        <dt>注文書・個別契約</dt><dd><DocMark ok={!!ct.client_order_doc} okText={docTitle(ct.client_order_doc)} ngText="もらっていない" />
          {!ct.client_order_doc && canEdit && <UploadButton dealId={id} companyId={d.client_company_id} onDone={reload} label="登録" className="sm" preset={{ doc_type: "注文書", side: "client" }} />}</dd>
        <dt>案件会社の契約</dt><dd><CompanyDocMarks basic={ct.client_has_basic} nda={ct.client_has_nda} ndaRequired={ct.client_nda_required} /></dd>
        <dt>注文書受領</dt><dd>{d.client_order_received_at ?? <span className="error-text">未受領</span>}</dd>
        <dt>要員側</dt><dd>{d.resource_contract_start ?? "?"} 〜 {d.resource_contract_end ?? "?"}</dd>
        <dt>注文書・個別契約</dt><dd><DocMark ok={!!ct.resource_order_doc} okText={docTitle(ct.resource_order_doc)} ngText="出していない" notNeeded={!ct.resource_order_required && !ct.resource_order_doc} title={ct.resource_order_required ? "" : "自社の要員のため不要"} />
          {!ct.resource_order_doc && !!ct.resource_order_required && canEdit && <UploadButton dealId={id} companyId={eng?.company_id ?? null} onDone={reload} label="登録" className="sm" preset={{ doc_type: "注文書", side: "resource" }} />}</dd>
        {!!ct.resource_order_required && <><dt>要員会社の契約</dt><dd><CompanyDocMarks basic={ct.bp_has_basic} nda={ct.bp_has_nda} ndaRequired={ct.bp_nda_required} /></dd></>}
        <dt>注文書送付</dt><dd>{d.resource_order_sent_at ?? <span className="error-text">未送付</span>}</dd>
        <dt>次回更新日</dt><dd className="b">{nextRenewal(d.client_contract_end, d.resource_contract_end) ?? "—"}</dd>
        <dt>更新対応</dt><dd>{d.renewal_status}</dd><dt>書類完了期限</dt><dd>{d.contract_docs_due}</dd></dl></div>
      <div className="card"><h3>精算・支払い</h3><dl>
        <dt>案件側 精算</dt><dd>{d.c_settle_lower ?? "—"}〜{d.c_settle_upper ?? "—"}h</dd>
        <dt>要員側 精算</dt><dd>{d.r_settle_lower ?? "—"}〜{d.r_settle_upper ?? "—"}h</dd>
        <dt>入金サイト</dt><dd>{site(d.client_pay_month_offset, d.client_pay_day)}</dd>
        <dt>支払サイト</dt><dd>{site(d.resource_pay_month_offset, d.resource_pay_day)}</dd>
        <dt>報告書送付</dt><dd>{d.report_send_required ? `必要 ${d.report_send_condition ?? ""}` : "不要"}</dd>
        <dt>提出ルール</dt><dd className="pre">{d.submit_rules}</dd></dl></div>
      <div className="card"><h3>期限（毎月）</h3><dl>
        {DUE_ROWS.map(([k, label]) => <span key={k} style={{ display: "contents" }}><dt>{label}</dt><dd>{dueRule(d, k)}</dd></span>)}
      </dl></div>
    </div>
    {(d.other_conditions || d.notes || d.client_text_evidence || d.resource_text_evidence || d.source_ref) && <div className="card"><dl>
      {d.other_conditions && <><dt>条件</dt><dd className="pre">{d.other_conditions}</dd></>}
      {d.client_text_evidence && <><dt>案件側エビデンス</dt><dd className="pre">{d.client_text_evidence}</dd></>}
      {d.resource_text_evidence && <><dt>要員側エビデンス</dt><dd className="pre">{d.resource_text_evidence}</dd></>}
      {d.notes && <><dt>備考</dt><dd className="pre">{d.notes}</dd></>}
      {d.source_ref && <><dt>元表</dt><dd>{d.source_ref}</dd></>}
    </dl></div>}

    <div className="tabs">
      <button className={tab === "monthly" ? "on" : ""} onClick={() => setTab("monthly")}>月次（{data.monthly.length}）</button>
      <button className={tab === "follow" ? "on" : ""} onClick={() => setTab("follow")}>フォロー（{data.followups.length}）</button>
      <button className={tab === "docs" ? "on" : ""} onClick={() => setTab("docs")}>書類（{data.documents.length}）</button>
    </div>
    {tab === "monthly" && <div className="table-wrap"><table>
      <thead><tr><th>対象月</th><th className="r">稼働</th><th className="r">売上</th><th className="r">原価</th><th className="r">支援費</th><th className="r">粗利</th><th className="r">案件側粗利</th><th className="r">要員側粗利</th><th>未対応</th></tr></thead>
      <tbody>{data.monthly.map((m: any) => <tr key={m.id}>
        <td><Link to={`/monthly?month=${m.month}#m${m.id}`}>{m.month}</Link></td><td className="r">{m.work_hours ?? "—"}</td>
        <td className="r"><Money v={m.calc_sales} /></td><td className="r"><Money v={m.calc_cost} /></td><td className="r"><Money v={m.calc_support_fee + m.extra_cost} /></td>
        <td className="r b"><Money v={m.profit.grossProfit} sign /></td><td className="r"><Money v={m.profit.salesSideProfit} sign /></td><td className="r"><Money v={m.profit.resourceSideProfit} sign /></td><td>{m.open_tasks.length ? <span className="error-text">{m.open_tasks.join("・")}</span> : "完了"}</td>
      </tr>)}</tbody></table>{!data.monthly.length && <p className="muted pad">月次の記録はまだありません（「月次・経理」で月を作成すると出ます）。</p>}</div>}
    {tab === "follow" && <div className="table-wrap"><table>
      <thead><tr><th>月</th><th>側</th><th>担当</th><th>連絡</th><th>記録</th><th>担当業務</th><th>増員予定</th><th>フェーズ</th><th>所感</th></tr></thead>
      <tbody>{data.followups.map((f: any) => <tr key={f.id}>
        <td><Link to={`/followups?month=${f.month}#f${f.id}`}>{f.month}</Link></td><td>{f.side === "client" ? "案件側" : "要員側"}</td><td>{f.owner_name}</td>
        <td>{f.contacted_at ?? <span className="muted">期限 {f.contact_due}</span>}</td><td>{f.recorded_at ?? <span className="muted">期限 {f.record_due}</span>}</td>
        <td>{f.duties}</td><td>{f.headcount_plan}</td><td>{f.phase}</td><td>{f.impression}</td>
      </tr>)}</tbody></table></div>}
    {tab === "docs" && <>{canEdit && <UploadButton dealId={id} companyId={d.client_company_id} onDone={reload} />}<DocumentList rows={data.documents} onChange={reload} canSend={canEdit} /></>}
  </Page>;
}

/** 削除した案件（30日以内なら復元できる） */
export function DealTrash() {
  const { data, error, reload } = useApi<any[]>("/deals/trash");
  const can = useCan();
  const left = (exp: string) => Math.max(0, Math.ceil((Date.parse(exp.replace(" ", "T") + "Z") - Date.now()) / 86400000));
  return <Page title="削除した案件" sub={can("manager") ? "削除から30日以内の案件を復元できます。30日を過ぎると自動で消えます（操作ログは残ります）。" : "自分が削除・登録・担当した案件のうち、削除から30日以内のものを復元できます。"}
    actions={<Link to="/deals" className="btn">案件一覧へ</Link>}>
    {!data ? <Loading error={error} /> : <div className="table-wrap"><table className="list">
      <thead><tr><th>案件名</th><th>案件会社</th><th>要員</th><th>登録者</th><th>削除した人</th><th>削除日時</th><th>復元できる残り</th><th></th></tr></thead>
      <tbody>{data.map((t) => <tr key={t.id}>
        <td>{t.project_name}</td><td>{t.client_name}</td><td>{t.engineer_name}</td><td>{t.created_by_name ?? "—"}</td><td>{t.deleted_by_name}</td>
        <td className="nowrap">{fmtJst(t.deleted_at)}</td><td>{left(t.expires_at)}日</td>
        <td><button className="sm primary" onClick={async () => {
          if (!confirm(`「${t.project_name}」を復元しますか？`)) return;
          const r = await attempt(() => api.post<{ id: number; cleared: string[] }>(`/deals/trash/${t.id}/restore`));
          if (r) { toast(r.cleared.length ? `復元しました（削除済みのため空欄にした項目：${r.cleared.join("・")}）` : "復元しました"); reload(); navigate(`/deals/${r.id}`); }
        }}>復元</button></td>
      </tr>)}</tbody>
    </table>{data.length === 0 && <p className="muted pad">復元できる案件はありません。</p>}</div>}
  </Page>;
}

/** D1 の UTC 日時（YYYY-MM-DD HH:MM:SS）を日本時間で表示 */
function fmtJst(utc: string) {
  const d = new Date(Date.parse(utc.replace(" ", "T") + "Z") + 9 * 3600000);
  return d.toISOString().slice(0, 16).replace("T", " ");
}
