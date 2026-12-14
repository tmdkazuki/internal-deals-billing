import { StrictMode, useCallback, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";
import { api } from "./api";
import { ROLE_LABEL } from "../shared/calc";
import { Link, LookupProvider, MeContext, Toaster, navigate, useLocation, type Me } from "./ui";
import { InvitePage, LoginPage, ResetPage, SetupPage, TotpPage } from "./pages/Auth";
import Dashboard from "./pages/Dashboard";
import { DealDetail, DealEdit, DealList } from "./pages/Deals";
import Monthly from "./pages/Monthly";
import Followups from "./pages/Followups";
import { HearingEdit, HearingList } from "./pages/Hearings";
import Documents from "./pages/Documents";
import { InvoiceDetail, InvoiceList } from "./pages/Invoices";
import Incentives from "./pages/Incentives";
import { Companies, Engineers } from "./pages/Masters";
import { Account, AuditLog, Settings, Users } from "./pages/Admin";

interface AuthState { needsSetup: boolean; appName: string; mailEnabled: boolean; user: Me | null; mfaPassed: boolean }

const NAV: { to: string; label: string; min?: "manager" | "executive"; icon: string }[] = [
  { to: "/", label: "ダッシュボード", icon: "◧" },
  { to: "/hearings", label: "ヒアリング", icon: "✎" },
  { to: "/deals", label: "案件", icon: "▤" },
  { to: "/monthly", label: "月次・経理", icon: "¥" },
  { to: "/followups", label: "フォロー", icon: "☏" },
  { to: "/documents", label: "契約書類", icon: "▢" },
  { to: "/invoices", label: "請求書", icon: "⎙", min: "manager" },
  { to: "/incentives", label: "インセンティブ", icon: "★" },
  { to: "/companies", label: "取引先", icon: "◎" },
  { to: "/engineers", label: "要員", icon: "☺" },
  { to: "/users", label: "ユーザー・権限", icon: "⚿", min: "executive" },
  { to: "/settings", label: "設定", icon: "⚙" },
];

function Routes() {
  const { path } = useLocation();
  const seg = path.split("/").filter(Boolean);
  switch (seg[0]) {
    case undefined: return <Dashboard />;
    case "deals":
      if (seg[1] === "new") return <DealEdit />;
      if (seg[1] && seg[2] === "edit") return <DealEdit id={Number(seg[1])} />;
      if (seg[1]) return <DealDetail id={Number(seg[1])} />;
      return <DealList />;
    case "monthly": return <Monthly />;
    case "followups": return <Followups />;
    case "hearings":
      if (seg[1]) return <HearingEdit id={seg[1] === "new" ? undefined : Number(seg[1])} />;
      return <HearingList />;
    case "documents": return <Documents />;
    case "invoices": return seg[1] ? <InvoiceDetail id={Number(seg[1])} /> : <InvoiceList />;
    case "incentives": return <Incentives />;
    case "companies": return <Companies />;
    case "engineers": return <Engineers />;
    case "users": return <Users />;
    case "settings": return <Settings />;
    case "audit": return <AuditLog />;
    case "account": return <Account />;
    default: return <div className="page"><h1>ページが見つかりません</h1><Link to="/">ダッシュボードへ</Link></div>;
  }
}

function Shell({ me, onLogout }: { me: Me; onLogout: () => void }) {
  const { path } = useLocation();
  const [open, setOpen] = useState(false);
  const rank = { member: 1, manager: 2, executive: 3 }[me.role];
  useEffect(() => setOpen(false), [path]);
  return <MeContext.Provider value={me}>
    <LookupProvider>
      <div className="shell">
        <aside className={open ? "open" : ""}>
          <div className="brand">SES管理</div>
          <nav>
            {NAV.filter((n) => !n.min || rank >= { manager: 2, executive: 3 }[n.min]).map((n) => {
              const active = n.to === "/" ? path === "/" : path.startsWith(n.to);
              return <Link key={n.to} to={n.to} className={active ? "active" : ""}><span className="ic">{n.icon}</span>{n.label}</Link>;
            })}
          </nav>
          <div className="me">
            <Link to="/account">{me.name}</Link>
            <span className={`role ${me.role}`}>{ROLE_LABEL[me.role]}</span>
            <button className="link" onClick={onLogout}>ログアウト</button>
          </div>
        </aside>
        <main>
          <button className="menu-btn" onClick={() => setOpen(!open)} aria-label="メニュー">☰</button>
          <Routes />
        </main>
      </div>
      <Toaster />
    </LookupProvider>
  </MeContext.Provider>;
}

function App() {
  const [st, setSt] = useState<AuthState | null>(null);
  const { path } = useLocation();
  const load = useCallback(() => api.get<AuthState>("/auth/state").then(setSt).catch(() => setSt(null)), []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { const f = () => load(); window.addEventListener("auth-expired", f); return () => window.removeEventListener("auth-expired", f); }, [load]);
  const logout = async () => { await api.post("/auth/logout"); navigate("/", true); load(); };

  if (path === "/invite") return <InvitePage onDone={load} />;
  if (path === "/reset") return <ResetPage />;
  if (!st) return <div className="loading">読み込み中…</div>;
  if (st.needsSetup) return <SetupPage onDone={load} />;
  if (!st.user) return <LoginPage onDone={load} mailEnabled={st.mailEnabled} />;
  if (!st.mfaPassed) return <TotpPage enabled={st.user.totpEnabled} onDone={load} onLogout={logout} />;
  return <Shell me={st.user} onLogout={logout} />;
}

createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
