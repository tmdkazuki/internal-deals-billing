import { createContext, useCallback, useContext, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { api } from "./api";
import { atLeast, yen, type Role } from "../shared/calc";

// ---------------- ルーター ----------------
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => { listeners.add(fn); window.addEventListener("popstate", fn); return () => { listeners.delete(fn); window.removeEventListener("popstate", fn); }; };
export function navigate(to: string, replace = false) {
  if (replace) history.replaceState(null, "", to); else history.pushState(null, "", to);
  listeners.forEach((f) => f());
  if (!to.includes("#")) window.scrollTo(0, 0);
}
export function useLocation() {
  const href = useSyncExternalStore(subscribe, () => location.pathname + location.search);
  const url = new URL(href, location.origin);
  return { path: url.pathname, query: url.searchParams };
}
export function Link({ to, children, className }: { to: string; children: ReactNode; className?: string }) {
  return <a href={to} className={className} onClick={(e) => { if (e.metaKey || e.ctrlKey) return; e.preventDefault(); navigate(to); }}>{children}</a>;
}

// ---------------- セッション・参照データ ----------------
export interface Me { id: number; email: string; name: string; role: Role; totpEnabled: boolean }
export interface Lookups {
  users: { id: number; name: string; role: Role }[];
  companies: { id: number; name: string; kind: string; contact_name: string | null }[];
  engineers: { id: number; name: string; company_id: number | null; company_name: string | null }[];
  reload: () => Promise<void>;
}
export const MeContext = createContext<Me | null>(null);
export const LookupContext = createContext<Lookups>({ users: [], companies: [], engineers: [], reload: async () => {} });
export const useMe = () => useContext(MeContext)!;
export const useLookups = () => useContext(LookupContext);
export const useCan = () => { const me = useMe(); return (r: Role) => atLeast(me.role, r); };

export function LookupProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<Omit<Lookups, "reload">>({ users: [], companies: [], engineers: [] });
  const reload = useCallback(() =>
    Promise.all([api.get("/users/options"), api.get("/companies"), api.get("/engineers")])
      .then(([users, companies, engineers]) => setState({ users, companies, engineers })).catch(() => {}), []);
  useEffect(() => { reload(); }, [reload]);
  return <LookupContext.Provider value={{ ...state, reload }}>{children}</LookupContext.Provider>;
}

/** 読み込み・再読み込み付きの GET */
export function useApi<T>(path: string | null) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!path) return;
    let live = true;
    setError(null);
    api.get<T>(path).then((d) => live && setData(d)).catch((e) => live && setError(e.message));
    return () => { live = false; };
  }, [path, tick]);
  return { data, error, reload: () => setTick((t) => t + 1), setData };
}

// ---------------- トースト ----------------
let toastFn: (msg: string, kind?: "ok" | "err") => void = () => {};
export const toast = (msg: string, kind: "ok" | "err" = "ok") => toastFn(msg, kind);
export function Toaster() {
  const [items, setItems] = useState<{ id: number; msg: string; kind: string }[]>([]);
  toastFn = (msg, kind = "ok") => {
    const id = Date.now() + Math.random();
    setItems((xs) => [...xs, { id, msg, kind }]);
    setTimeout(() => setItems((xs) => xs.filter((x) => x.id !== id)), kind === "err" ? 6000 : 2500);
  };
  return <div className="toasts">{items.map((t) => <div key={t.id} className={`toast ${t.kind}`}>{t.msg}</div>)}</div>;
}
/** 非同期処理を実行してエラーをトーストに出す */
export async function attempt<T>(fn: () => Promise<T>, ok?: string): Promise<T | undefined> {
  try { const r = await fn(); if (ok) toast(ok); return r; } catch (e: any) { toast(e.message ?? String(e), "err"); return undefined; }
}

// ---------------- 表示部品 ----------------
export const Money = ({ v, sign }: { v: number | null | undefined; sign?: boolean }) =>
  <span className={`num ${sign && (v ?? 0) < 0 ? "neg" : ""}`}>{yen(v)}</span>;

export function Page({ title, actions, children, sub }: { title: string; actions?: ReactNode; children: ReactNode; sub?: ReactNode }) {
  useEffect(() => { document.title = `${title} | SES管理`; }, [title]);
  return <div className="page">
    <div className="page-head"><div><h1>{title}</h1>{sub && <div className="sub">{sub}</div>}</div><div className="actions">{actions}</div></div>
    {children}
  </div>;
}

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const f = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", f);
    return () => window.removeEventListener("keydown", f);
  }, [onClose]);
  return <div className="modal-bg" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
    <div className={`modal ${wide ? "wide" : ""}`} role="dialog" aria-label={title}>
      <div className="modal-head"><h2>{title}</h2><button className="ghost" onClick={onClose} aria-label="閉じる">✕</button></div>
      <div className="modal-body">{children}</div>
    </div>
  </div>;
}

export const Loading = ({ error }: { error?: string | null }) =>
  error ? <div className="error-box">{error}</div> : <div className="loading">読み込み中…</div>;

export function MonthPicker({ value, onChange }: { value: string; onChange: (m: string) => void }) {
  const shift = (n: number) => { const [y, m] = value.split("-").map(Number); const d = new Date(y, m - 1 + n, 1); onChange(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`); };
  return <div className="month-picker">
    <button className="ghost" onClick={() => shift(-1)} aria-label="前月">‹</button>
    <input type="month" value={value} onChange={(e) => e.target.value && onChange(e.target.value)} />
    <button className="ghost" onClick={() => shift(1)} aria-label="翌月">›</button>
  </div>;
}

export const LEVEL_LABEL: Record<string, string> = { overdue: "期限超過", today: "本日", soon: "まもなく", info: "確認" };
export const Badge = ({ kind, children }: { kind: string; children: ReactNode }) => <span className={`badge ${kind}`}>{children}</span>;

export const STATUS_LABEL: Record<string, string> = { planned: "予定", active: "稼働中", ended: "終了" };
export const INVOICE_STATUS: Record<string, string> = { draft: "下書き", issued: "発行済", sent: "送付済", paid: "入金済", void: "取消" };

// ---------------- 汎用フォーム ----------------
export type FieldType = "text" | "textarea" | "number" | "yen" | "percent" | "date" | "time" | "month" | "email" | "select" | "user" | "client" | "company" | "bp" | "engineer" | "checkbox";
export interface FieldDef { key: string; label: string; type?: FieldType; options?: string[] | [string, string][]; hint?: string; wide?: boolean; minRole?: Role; required?: boolean; placeholder?: string }
export interface FieldGroup { title: string; fields: FieldDef[]; note?: string; cols?: number }

/** 選択肢に無いものをその場で登録する小さな入力欄 */
function InlineCreate({ label, onCreate, onCancel }: { label: string; onCreate: (name: string) => Promise<void>; onCancel: () => void }) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const go = async () => { if (!name.trim()) return; setBusy(true); await onCreate(name.trim()); setBusy(false); };
  return <div className="inline-create">
    <input autoFocus placeholder={label} value={name} onChange={(e) => setName(e.target.value)}
      onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); go(); } if (e.key === "Escape") onCancel(); }} />
    <button type="button" className="primary sm" disabled={busy || !name.trim()} onClick={go}>登録</button>
    <button type="button" className="sm ghost" onClick={onCancel}>取消</button>
  </div>;
}

export function FieldInput({ f, value, onChange, disabled, all, patch }: { f: FieldDef; value: any; onChange: (v: any) => void; disabled?: boolean; all?: Record<string, any>; patch?: (p: Record<string, any>) => void }) {
  const lk = useLookups();
  const [creating, setCreating] = useState(false);
  const t = f.type ?? "text";
  const v = value ?? "";
  const num = (s: string) => (s === "" ? null : Number(s));
  const common = { id: `f-${f.key}`, disabled, placeholder: f.placeholder };
  switch (t) {
    case "textarea": return <textarea {...common} rows={3} value={v} onChange={(e) => onChange(e.target.value)} />;
    case "number": case "yen": return <input {...common} type="number" step={t === "yen" ? 1 : "any"} value={v} onChange={(e) => onChange(num(e.target.value))} className={t === "yen" ? "num" : ""} />;
    case "percent": return <div className="suffix"><input {...common} type="number" step="0.1" value={value == null || value === "" ? "" : Math.round(Number(value) * 10000) / 100} onChange={(e) => onChange(e.target.value === "" ? null : Number(e.target.value) / 100)} /><span>%</span></div>;
    case "date": case "time": case "month": case "email": return <input {...common} type={t} value={v} onChange={(e) => onChange(e.target.value || null)} />;
    case "checkbox": return <input {...common} type="checkbox" checked={!!value} onChange={(e) => onChange(e.target.checked ? 1 : 0)} />;
    case "select": return <select {...common} value={v} onChange={(e) => onChange(e.target.value || null)}>
      <option value="">—</option>
      {(f.options ?? []).map((o) => Array.isArray(o) ? <option key={o[0]} value={o[0]}>{o[1]}</option> : <option key={o} value={o}>{o}</option>)}
    </select>;
    case "user": return <select {...common} value={v} onChange={(e) => onChange(num(e.target.value))}>
      <option value="">—</option>{lk.users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
    </select>;
    case "client": case "company": return <select {...common} value={v} onChange={(e) => onChange(num(e.target.value))}>
      <option value="">{t === "company" ? "自社" : "—"}</option>
      {lk.companies.filter((c) => t === "client" ? c.kind !== "bp" : c.kind !== "client").map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
    </select>;
    case "bp": {
      if (creating) return <InlineCreate label="要員会社名（例：〇〇株式会社）" onCancel={() => setCreating(false)} onCreate={async (name) => {
        const r = await attempt(() => api.post("/companies", { name, kind: "bp" }), `要員会社「${name}」を登録しました`);
        if (r) { await lk.reload(); patch?.({ [f.key]: r.id, engineer_id: null }); setCreating(false); }
      }} />;
      return <select {...common} value={v} onChange={(e) => {
        if (e.target.value === "__new") return setCreating(true);
        const id = num(e.target.value);
        const co = lk.companies.find((c) => c.id === id);
        const eng = lk.engineers.find((x) => x.id === all?.engineer_id);
        patch?.({ [f.key]: id, ...(eng && (eng.company_id ?? null) !== id ? { engineer_id: null } : {}), ...(co?.contact_name && !all?.resource_contact ? { resource_contact: co.contact_name } : {}) });
      }}>
        <option value="">自社（BPなし）</option>
        {lk.companies.filter((c) => c.kind !== "client").map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        <option value="__new">＋新しい要員会社を登録</option>
      </select>;
    }
    case "engineer": {
      const companyId = all && "resource_company_id" in all ? all.resource_company_id ?? null : undefined;
      const list = companyId === undefined ? lk.engineers : lk.engineers.filter((x) => (x.company_id ?? null) === companyId);
      if (creating) return <InlineCreate label="要員名（例：山田 太郎）" onCancel={() => setCreating(false)} onCreate={async (name) => {
        const r = await attempt(() => api.post("/engineers", { name, company_id: companyId ?? null, contact_name: all?.resource_contact ?? null }), `要員「${name}」を登録しました`);
        if (r) { await lk.reload(); onChange(r.id); setCreating(false); }
      }} />;
      return <select {...common} value={v} onChange={(e) => {
        if (e.target.value === "__new") return setCreating(true);
        const id = num(e.target.value);
        const eng = lk.engineers.find((x) => x.id === id);
        if (patch && all && "resource_company_id" in all && eng) patch({ [f.key]: id, resource_company_id: eng.company_id ?? null });
        else onChange(id);
      }}>
        <option value="">—</option>{list.map((x) => <option key={x.id} value={x.id}>{x.name}{companyId === undefined ? `（${x.company_name ?? "自社"}）` : ""}</option>)}
        <option value="__new">＋新しい要員を登録</option>
      </select>;
    }
    default: return <input {...common} type="text" value={v} onChange={(e) => onChange(e.target.value)} />;
  }
}

export function FieldForm({ groups, value, onChange }: { groups: FieldGroup[]; value: Record<string, any>; onChange: (v: Record<string, any>) => void }) {
  const can = useCan();
  return <div className="field-form">
    {groups.map((g) => <fieldset key={g.title}>
      <legend>{g.title}</legend>
      {g.note && <p className="note">{g.note}</p>}
      <div className={g.cols ? `grid cols-${g.cols}` : "grid"}>
        {g.fields.map((f) => {
          const locked = f.minRole ? !can(f.minRole) : false;
          return <label key={f.key} className={`${f.wide || f.type === "textarea" ? "wide" : ""} ${f.type === "checkbox" ? "check" : ""}`} htmlFor={`f-${f.key}`}>
            <span className="lbl">{f.label}{f.required && <em>*</em>}{locked && <small>（{f.minRole === "manager" ? "マネージャー以上" : "経営メンバー"}のみ変更可）</small>}</span>
            <FieldInput f={f} value={value[f.key]} disabled={locked} all={value} onChange={(v) => onChange({ ...value, [f.key]: v })} patch={(p) => onChange({ ...value, ...p })} />
            {f.hint && <small className="hint">{f.hint}</small>}
          </label>;
        })}
      </div>
    </fieldset>)}
  </div>;
}

/** 一覧の絞り込み（文字列一致） */
export const matches = (q: string, ...xs: unknown[]) => !q || xs.some((x) => String(x ?? "").toLowerCase().includes(q.toLowerCase()));

export const userName = (lk: Lookups, id: number | null | undefined) => lk.users.find((u) => u.id === id)?.name ?? "";
