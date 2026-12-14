// ログイン・初期設定・2段階認証・招待・パスワード再設定
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import QRCode from "qrcode";
import { api } from "../api";
import { navigate, useLocation } from "../ui";

function Card({ title, children, sub }: { title: string; children: ReactNode; sub?: ReactNode }) {
  return <div className="auth-wrap"><div className="auth-card">
    <div className="brand">SES管理</div>
    <h1>{title}</h1>{sub && <p className="sub">{sub}</p>}
    {children}
  </div></div>;
}

function useSubmit(fn: () => Promise<void>) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setError(null);
    try { await fn(); } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  };
  return { busy, error, submit };
}

const PW_HINT = "12文字以上・英字と数字を含める";

export function SetupPage({ onDone }: { onDone: () => void }) {
  const [f, setF] = useState({ email: "", name: "", password: "" });
  const s = useSubmit(async () => { await api.post("/auth/setup", f); onDone(); });
  return <Card title="初期設定" sub="最初の管理者（経営メンバー）を登録します。次の画面で2段階認証を設定します。">
    <form onSubmit={s.submit}>
      <label>氏名<input required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
      <label>メールアドレス<input type="email" required autoComplete="username" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></label>
      <label>パスワード<input type="password" required autoComplete="new-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /><small>{PW_HINT}</small></label>
      {s.error && <div className="error-box">{s.error}</div>}
      <button className="primary block" disabled={s.busy}>登録する</button>
    </form>
  </Card>;
}

export function LoginPage({ onDone, mailEnabled }: { onDone: () => void; mailEnabled: boolean }) {
  const [f, setF] = useState({ email: "", password: "" });
  const [forgot, setForgot] = useState(false);
  const [sent, setSent] = useState(false);
  const s = useSubmit(async () => {
    if (forgot) { await api.post("/auth/forgot", { email: f.email }); setSent(true); return; }
    await api.post("/auth/login", f); onDone();
  });
  return <Card title={forgot ? "パスワード再設定" : "ログイン"} sub={forgot ? "登録メールアドレスに再設定リンクを送ります。" : "メールアドレスとパスワードを入力してください。次に2段階認証のコードを確認します。"}>
    {sent ? <p>登録があれば再設定メールを送りました。メールのリンクから再設定してください。</p> :
      <form onSubmit={s.submit}>
        <label>メールアドレス<input type="email" required autoComplete="username" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></label>
        {!forgot && <label>パスワード<input type="password" required autoComplete="current-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></label>}
        {s.error && <div className="error-box">{s.error}</div>}
        <button className="primary block" disabled={s.busy}>{forgot ? "再設定メールを送る" : "次へ"}</button>
      </form>}
    {mailEnabled && <p className="center"><button className="link" onClick={() => { setForgot(!forgot); setSent(false); }}>{forgot ? "ログインに戻る" : "パスワードを忘れた場合"}</button></p>}
    {!mailEnabled && <p className="muted small center">パスワードを忘れた場合は経営メンバーに招待リンクの再発行を依頼してください。</p>}
  </Card>;
}

export function TotpPage({ enabled, onDone, onLogout }: { enabled: boolean; onDone: () => void; onLogout: () => void }) {
  const [code, setCode] = useState("");
  const [setup, setSetup] = useState<{ secret: string; url: string; qr: string } | null>(null);
  const started = useRef(false);
  useEffect(() => {
    if (enabled || started.current) return;
    started.current = true;
    api.post<{ secret: string; url: string }>("/auth/totp/setup").then(async (r) => setSetup({ ...r, qr: await QRCode.toDataURL(r.url, { margin: 1, width: 200 }) })).catch(() => {});
  }, [enabled]);
  const s = useSubmit(async () => { await api.post(enabled ? "/auth/totp/verify" : "/auth/totp/enable", { code }); onDone(); });
  return <Card title="2段階認証" sub={enabled ? "認証アプリ（Google Authenticator・Microsoft Authenticator など）に表示されている6桁のコードを入力してください。" : "認証アプリで下の QR コードを読み取り、表示された6桁のコードを入力してください。"}>
    {!enabled && setup && <div className="qr">
      <img src={setup.qr} alt="2段階認証の QR コード" width={200} height={200} />
      <details><summary>QR を読めない場合</summary><code className="secret">{setup.secret}</code></details>
    </div>}
    <form onSubmit={s.submit}>
      <label>確認コード<input inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} required autoFocus value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} className="otp" /></label>
      {s.error && <div className="error-box">{s.error}</div>}
      <button className="primary block" disabled={s.busy}>{enabled ? "確認する" : "設定して始める"}</button>
    </form>
    <p className="center"><button className="link" onClick={onLogout}>別のアカウントでログイン</button></p>
  </Card>;
}

export function InvitePage({ onDone }: { onDone: () => void }) {
  const { query } = useLocation();
  const token = query.get("token") ?? "";
  const [inv, setInv] = useState<{ email: string; name: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [pw, setPw] = useState("");
  useEffect(() => { api.get(`/auth/invite/${encodeURIComponent(token)}`).then(setInv).catch((e) => setErr(e.message)); }, [token]);
  const s = useSubmit(async () => { await api.post("/auth/invite/accept", { token, password: pw }); navigate("/", true); onDone(); });
  if (err) return <Card title="招待"><div className="error-box">{err}</div></Card>;
  if (!inv) return <Card title="招待"><p>確認中…</p></Card>;
  return <Card title="アカウントの設定" sub={`${inv.name} さん（${inv.email}）のパスワードを設定します。次の画面で2段階認証を設定します。`}>
    <form onSubmit={s.submit}>
      <input type="email" hidden readOnly autoComplete="username" value={inv.email} />
      <label>パスワード<input type="password" required autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} /><small>{PW_HINT}</small></label>
      {s.error && <div className="error-box">{s.error}</div>}
      <button className="primary block" disabled={s.busy}>設定する</button>
    </form>
  </Card>;
}

export function ResetPage() {
  const { query } = useLocation();
  const [pw, setPw] = useState("");
  const [done, setDone] = useState(false);
  const s = useSubmit(async () => { await api.post("/auth/reset", { token: query.get("token"), password: pw }); setDone(true); });
  return <Card title="パスワード再設定">
    {done ? <><p>再設定しました。新しいパスワードでログインしてください。</p><button className="primary block" onClick={() => navigate("/", true)}>ログインへ</button></> :
      <form onSubmit={s.submit}>
        <label>新しいパスワード<input type="password" required autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} /><small>{PW_HINT}</small></label>
        {s.error && <div className="error-box">{s.error}</div>}
        <button className="primary block" disabled={s.busy}>再設定する</button>
      </form>}
  </Card>;
}
