import { useEffect, useState } from "react";
import { api } from "../api";
import { ROLE_LABEL, type Role } from "../../shared/calc";
import { attempt, Link, Loading, Modal, Page, toast, useApi, useCan, useMe, useLookups } from "../ui";

export function Users() {
  const { data, error, reload } = useApi<any>("/users");
  const me = useMe();
  const lk = useLookups();
  const [inv, setInv] = useState<any>(null);
  const [link, setLink] = useState<{ link: string; to: string; sent: boolean; mailError: string | null } | null>(null);
  const invite = async (body: { email: string; name: string; role: string }) => {
    const r = await attempt(() => api.post("/users/invite", body));
    if (r) { setLink(r); reload(); }
    return r;
  };
  return <Page title="ユーザー・権限" sub="メンバー：自分の担当案件のみ ／ マネージャー：全案件・請求書の発行 ／ 経営メンバー：ユーザー管理・設定・削除"
    actions={<button className="primary" onClick={() => { setInv({ email: "", name: "", role: "member" }); setLink(null); }}>＋招待</button>}>
    {!data ? <Loading error={error} /> : <>
      <div className="table-wrap"><table>
        <thead><tr><th>氏名</th><th>メール</th><th>権限</th><th>2段階認証</th><th>状態</th><th></th></tr></thead>
        <tbody>{data.users.map((u: any) => <tr key={u.id}>
          <td>{u.name}</td><td>{u.email}</td>
          <td><select value={u.role} disabled={u.id === me.id} onChange={async (e) => { if (await attempt(() => api.patch(`/users/${u.id}`, { role: e.target.value }), "権限を変更しました")) { reload(); lk.reload(); } }}>
            {(["member", "manager", "executive"] as Role[]).map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</select></td>
          <td>{u.totp_enabled ? "設定済み" : <span className="error-text">未設定</span>}</td>
          <td>{u.active ? (u.locked_until ? "ロック中" : "有効") : <span className="muted">無効</span>}</td>
          <td className="nowrap">{u.id !== me.id && <>
            <button className="sm" onClick={async () => { if (confirm(`${u.name} さんの2段階認証をリセットします。次回ログイン時に再設定が必要です。`) && await attempt(() => api.post(`/users/${u.id}/reset-2fa`), "リセットしました")) reload(); }}>2FAリセット</button>
            <button className="sm ghost" onClick={async () => { if (await attempt(() => api.patch(`/users/${u.id}`, { active: u.active ? 0 : 1 }), u.active ? "無効にしました" : "有効にしました")) reload(); }}>{u.active ? "無効にする" : "有効にする"}</button>
          </>}</td>
        </tr>)}</tbody></table></div>
      {data.invites.length > 0 && <section className="card"><h2>招待中（まだ登録していない人）</h2>
        <div className="table-wrap"><table>
          <thead><tr><th>氏名</th><th>メール</th><th>権限</th><th>リンクの期限</th><th></th></tr></thead>
          <tbody>{data.invites.map((i: any) => <tr key={i.email}>
            <td>{i.name}</td><td>{i.email}</td><td>{ROLE_LABEL[i.role as Role]}</td><td className="nowrap">{i.expires_at}</td>
            <td><button className="sm" onClick={async () => { if (confirm(`${i.email} に招待メールを送り直します。前のリンクは使えなくなります。`)) { setInv({ email: i.email, name: i.name, role: i.role }); setLink(null); await invite({ email: i.email, name: i.name, role: i.role }); } }}>招待メールを再送</button></td>
          </tr>)}</tbody>
        </table></div></section>}
      <p><Link to="/audit">操作ログを見る</Link></p>
    </>}
    {inv && <Modal title="ユーザーの招待" onClose={() => setInv(null)}>
      {link ? <>
        {link.sent
          ? <p className="ok-text"><b>✓ 招待メールを {link.to} に送りました。</b></p>
          : <p className="error-text"><b>招待メールを送れませんでした。</b><br />理由：{link.mailError}<br /><span className="muted small">「設定 → メール送信」を確認してから「招待メールを再送」を押すか、下のリンクを本人に安全な方法で伝えてください。</span></p>}
        <p className="muted small">招待リンク（7日間有効・1回限り）。届かないときは迷惑メールフォルダも確認してもらってください。</p>
        <input readOnly value={link.link} onFocus={(e) => e.target.select()} className="mono" />
        <div className="form-foot"><button className="primary" onClick={() => setInv(null)}>閉じる</button></div>
      </> : <form onSubmit={async (e) => { e.preventDefault(); await invite(inv); }}>
        <div className="field-form"><div className="grid">
          <label>氏名<input required value={inv.name} onChange={(e) => setInv({ ...inv, name: e.target.value })} /></label>
          <label>メールアドレス（招待メールの宛先）<input type="email" required value={inv.email} onChange={(e) => setInv({ ...inv, email: e.target.value })} /></label>
          <label>権限<select value={inv.role} onChange={(e) => setInv({ ...inv, role: e.target.value })}>{(["member", "manager", "executive"] as Role[]).map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</select></label>
        </div></div>
        <div className="form-foot"><button type="button" onClick={() => setInv(null)}>キャンセル</button><button className="primary">招待する</button></div>
      </form>}
    </Modal>}
  </Page>;
}

const SETTING_FIELDS: [string, string, string?][] = [
  ["company_name", "自社名（請求書の発行元）"], ["company_address", "住所", "textarea"], ["company_tel", "電話番号"],
  ["registration_no", "適格請求書発行事業者 登録番号", undefined], ["bank_info", "振込先", "textarea"],
  ["invoice_prefix", "請求書番号の接頭辞"], ["tax_rate", "消費税率（0.1 = 10%）"],
  ["billing_user_id", "請求書送付の担当（自社）", "user"],
  ["due_report_received", "作業報告書の受領期限（翌月◯日）"], ["due_report_sent", "作業報告書の送付期限（翌月◯日）"],
  ["due_bp_invoice", "BP請求書の受領期限（翌月◯日）"], ["due_client_invoice", "顧客請求書の発行・送付期限（翌月◯日）"],
  ["due_contact", "フォロー連絡の期限（当月◯日）"], ["due_record", "フォロー記録の期限（当月◯日）"],
  ["renewal_alert_days", "契約終了の何日前から更新アラート"], ["soon_days", "期限の何日前から「まもなく」"],
  ["alert_email", "アラートまとめの送信先メール（任意）"],
];

/** 用途・表示名・説明・送信元の設定キー・返信先の設定キー */
const MAIL_ROWS: [string, string, string, string, string][] = [
  ["notice", "共通（既定）", "下の各用途が空欄のときに使う", "mail_from", "mail_reply_notice"],
  ["invite", "招待", "新しいユーザーへの招待メール", "mail_from_invite", "mail_reply_invite"],
  ["reset", "パスワード再設定", "「パスワードを忘れた」のリンク", "mail_from_reset", "mail_reply_reset"],
  ["alert", "期限アラート", "毎朝9時の担当者ごとのアラート・まとめ", "mail_from_alert", "mail_reply_alert"],
  ["invoice", "請求書", "請求書の送付", "mail_from_invoice", "mail_reply_invoice"],
  ["contract", "契約書類", "契約書・注文書などの送付", "mail_from_contract", "mail_reply_contract"],
];

export function Settings() {
  const { data, error, reload } = useApi<any>("/settings");
  const can = useCan();
  const lk = useLookups();
  const [v, setV] = useState<any>(null);
  useEffect(() => { if (data) setV(data); }, [data]);
  if (!v) return <Page title="設定"><Loading error={error} /></Page>;
  const editable = can("executive");
  return <Page title="設定" sub={editable ? "経営メンバーのみ変更できます。期限の既定値は、次に作成する月次行から反映されます。" : "設定の変更は経営メンバーのみです。"}
    actions={<><Link to="/account" className="btn">自分のアカウント</Link>
      {editable && <button onClick={async () => { const r = await attempt(() => api.post("/alerts/run")); if (r) toast(`当月の月次行を作成し、アラート ${r.alerts}件を処理しました（メール送信 ${r.mails ?? 0}件）`); }}>アラートを今すぐ送る</button>}
      {editable && <button className="primary" onClick={async () => { const body: any = {}; for (const [k] of SETTING_FIELDS) body[k] = v[k]; for (const [, , , f, r] of MAIL_ROWS) { body[f] = v[f] ?? ""; body[r] = v[r] ?? ""; } if (await attempt(() => api.put("/settings", body), "保存しました")) reload(); }}>保存</button>}</>}>
    <section className="card">
      <h2>メール送信</h2>
      <p className="note">用途ごとに送信元（差出人）と返信先を分けられます。送信元は Resend で認証したドメインのアドレスにしてください（例：<code>billing@mail.自社ドメイン</code>）。各用途を空欄にすると「共通」のアドレスを使います。宛先は、招待は招待した人、パスワード再設定は本人、期限アラートは各担当者のメールアドレスです。</p>
      <dl>
        <dt>API キー</dt><dd>{v._hasMailKey ? <span className="ok-text">登録済み</span> : <span className="error-text">未登録（Cloudflare の Workers 設定で RESEND_API_KEY を追加）</span>}</dd>
        <dt>状態</dt><dd>{v._mailEnabled ? <span className="ok-text">送信できます</span> : <span className="error-text">送信できません</span>}</dd>
      </dl>
      <div className="table-wrap" style={{ marginTop: 10 }}><table>
        <thead><tr><th>用途</th><th>送信元（差出人）</th><th>返信先（任意）</th><th></th></tr></thead>
        <tbody>{MAIL_ROWS.map(([purpose, label, hint, fromKey, replyKey]) => <tr key={purpose}>
          <td className="nowrap"><b>{label}</b><div className="muted small">{hint}</div></td>
          <td><input disabled={!editable} placeholder={purpose === "notice" ? (v._envMailFrom || "例：SES管理 <noreply@mail.example.co.jp>") : `空欄なら共通（${v.mail_from || v._envMailFrom || "未設定"}）`} value={v[fromKey] ?? ""} onChange={(e) => setV({ ...v, [fromKey]: e.target.value })} /></td>
          <td><input disabled={!editable} placeholder={purpose === "notice" ? "例：info@example.co.jp" : `空欄なら共通（${v.mail_reply_notice || "なし"}）`} value={v[replyKey] ?? ""} onChange={(e) => setV({ ...v, [replyKey]: e.target.value })} /></td>
          <td>{editable && <button className="sm" onClick={async () => { const r = await attempt(() => api.post("/settings/test-mail", { purpose })); if (r) toast(`${r.to} に送りました（差出人：${r.from}）`); }}>テスト送信</button>}</td>
        </tr>)}</tbody>
      </table></div>
      <p className="muted small" style={{ marginTop: 6 }}>テスト送信は自分宛てに届きます。アドレスを変えたら、先に右上の「保存」を押してください。</p>
    </section>
    <div className="field-form"><fieldset><legend>自社・請求書・期限</legend><div className="grid">
      {SETTING_FIELDS.map(([k, label, t]) => <label key={k} className={t === "textarea" ? "wide" : ""}>{label}
        {t === "textarea" ? <textarea rows={3} disabled={!editable} value={v[k] ?? ""} onChange={(e) => setV({ ...v, [k]: e.target.value })} />
          : t === "user" ? <select disabled={!editable} value={v[k] ?? ""} onChange={(e) => setV({ ...v, [k]: e.target.value })}><option value="">—</option>{lk.users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select>
            : <input disabled={!editable} value={v[k] ?? ""} onChange={(e) => setV({ ...v, [k]: e.target.value })} />}
      </label>)}
    </div></fieldset></div>
  </Page>;
}

/** 権限ごとにできること（サーバー側の制限と合わせる） */
const PERMISSIONS: [string, Role][] = [
  ["すべての案件・月次（稼働時間など）の閲覧", "member"],
  ["案件の登録", "member"],
  ["自分が登録した案件・担当の案件の編集・複製・削除（削除は30日以内なら復元可）", "member"],
  ["取引先・要員の登録・編集", "member"],
  ["自分が登録した案件・担当の案件の月次（稼働時間など）・フォローの入力", "member"],
  ["書類（契約書など）のアップロード", "member"],
  ["ほかの人の案件の編集・複製・月次の入力", "manager"],
  ["すべての案件の削除・復元", "manager"],
  ["月次の金額の上書き", "manager"],
  ["請求書の作成・発行・送付", "manager"],
  ["インセンティブの閲覧", "manager"],
  ["書類・取引先・要員の削除", "manager"],
  ["インセンティブの設定（率・担当・支払月）", "executive"],
  ["ユーザーの招待・権限変更・設定・操作ログ", "executive"],
];

function MyPermissions() {
  const can = useCan();
  const yes = PERMISSIONS.filter(([, r]) => can(r));
  const no = PERMISSIONS.filter(([, r]) => !can(r));
  return <section className="card narrow"><h2>あなたの権限でできること</h2>
    <ul>{yes.map(([t]) => <li key={t}><span className="ok-text">○</span> {t}</li>)}</ul>
    {no.length > 0 && <>
      <h3 style={{ marginTop: 12 }}>まだできないこと</h3>
      <ul>{no.map(([t, r]) => <li key={t}><span className="error-text">×</span> {t} <span className="muted small">（{r === "executive" ? "経営メンバーのみ" : `${ROLE_LABEL[r]}以上`}）</span></li>)}</ul>
      <p className="note">必要な場合は、経営メンバーに権限の変更を依頼してください。</p>
    </>}
  </section>;
}

export function Account() {
  const me = useMe();
  const [f, setF] = useState({ current: "", next: "" });
  return <Page title="自分のアカウント" sub={`${me.name}（${me.email}）／ ${ROLE_LABEL[me.role]}`}>
    <section className="card narrow"><h2>パスワードの変更</h2>
      <form onSubmit={async (e) => { e.preventDefault(); if (await attempt(() => api.post("/auth/password", f), "変更しました（他の端末はログアウトされます）")) setF({ current: "", next: "" }); }}>
        <input type="email" hidden readOnly autoComplete="username" value={me.email} />
        <label className="block-label">現在のパスワード<input type="password" autoComplete="current-password" required value={f.current} onChange={(e) => setF({ ...f, current: e.target.value })} /></label>
        <label className="block-label">新しいパスワード（12文字以上・英字と数字）<input type="password" autoComplete="new-password" required value={f.next} onChange={(e) => setF({ ...f, next: e.target.value })} /></label>
        <button className="primary">変更する</button>
      </form>
      <p className="note">2段階認証の端末を変える場合は、経営メンバーに「2FAリセット」を依頼してください。</p>
    </section>
    <MyPermissions />
  </Page>;
}

export function AuditLog() {
  const { data, error } = useApi<any[]>("/audit");
  return <Page title="操作ログ" sub="直近300件">
    {!data ? <Loading error={error} /> : <div className="table-wrap"><table>
      <thead><tr><th>日時（UTC）</th><th>ユーザー</th><th>操作</th><th>対象</th><th>内容</th><th>IP</th></tr></thead>
      <tbody>{data.map((a) => <tr key={a.id}><td className="nowrap">{a.created_at}</td><td>{a.user_name}</td><td>{a.action}</td><td>{a.entity}{a.entity_id ? `#${a.entity_id}` : ""}</td><td className="clip mono small">{a.detail}</td><td className="small">{a.ip}</td></tr>)}</tbody>
    </table></div>}
  </Page>;
}
