// 金額・粗利・インセンティブ・期限の計算（サーバーと画面の両方で使う）

export type Role = "member" | "manager" | "executive";
export const ROLE_LABEL: Record<Role, string> = {
  member: "メンバー",
  manager: "マネージャー",
  executive: "経営メンバー",
};
export const ROLE_RANK: Record<Role, number> = { member: 1, manager: 2, executive: 3 };
export const atLeast = (role: Role, min: Role) => ROLE_RANK[role] >= ROLE_RANK[min];

export interface SettleTerms {
  base: number;           // 月額単価
  lower?: number | null;  // 精算下限（時間）
  upper?: number | null;  // 精算上限（時間）
  underRate?: number | null; // 控除単価（円/h）。未指定なら base/lower
  overRate?: number | null;  // 超過単価（円/h）。未指定なら base/upper
  unitMinutes?: number | null; // 精算単位（分）。控除は単位に切り上げ、超過は単位に切り捨て。0・空欄なら丸めない
  fixed?: boolean | number | null; // 精算：固定（稼働時間にかかわらず単価のまま）
}

/** 稼働時間から精算後の金額を出す（上下割・10円未満切り捨て） */
export function settle(t: SettleTerms, hours?: number | null): number {
  const base = t.base || 0;
  if (t.fixed || hours == null || !t.lower || !t.upper) return base;
  const unit = Number(t.unitMinutes) || 0;
  if (hours < t.lower) {
    const rate = t.underRate || Math.floor(base / t.lower / 10) * 10;
    let min = Math.round((t.lower - hours) * 60);           // 足りない時間（分）
    if (unit > 0) min = Math.ceil(min / unit) * unit;         // 例：30分単位で15分不足 → 30分控除
    return base - Math.round((min / 60) * rate);
  }
  if (hours > t.upper) {
    const rate = t.overRate || Math.floor(base / t.upper / 10) * 10;
    let min = Math.round((hours - t.upper) * 60);           // 超えた時間（分）
    if (unit > 0) min = Math.floor(min / unit) * unit;        // 例：30分単位で45分超過 → 30分超過
    return base + Math.round((min / 60) * rate);
  }
  return base;
}

/** 月次行（案件の精算条件つき）から、売上側（案件側）・原価側（要員側）の精算条件を作る */
export const salesTerms = (r: any): SettleTerms => ({ base: r.price, lower: r.c_settle_lower, upper: r.c_settle_upper, underRate: r.c_under_rate, overRate: r.c_over_rate, unitMinutes: r.c_settle_unit, fixed: r.c_settle_fixed });
export const costTerms = (r: any): SettleTerms => ({ base: r.cost, lower: r.r_settle_lower, upper: r.r_settle_upper, underRate: r.r_under_rate, overRate: r.r_over_rate, unitMinutes: r.r_settle_unit, fixed: r.r_settle_fixed });

export interface ProfitInput {
  sales: number;
  cost: number;
  supportFee: number;
  extraCost: number;
  salesOwnerId: number | null;
  resourceOwnerId: number | null;
  salesRate: number;     // 0.1 = 10%
  resourceRate: number;
  salesIncentiveOwnerId?: number | null;    // 未指定なら案件担当
  resourceIncentiveOwnerId?: number | null; // 未指定なら要員担当
}

export interface ProfitResult {
  grossProfit: number;           // 全体の粗利
  salesSideProfit: number;       // 案件側に配分する粗利（半分）
  resourceSideProfit: number;    // 要員側に配分する粗利（半分）
  salesIncentive: number;        // 案件側インセン金額
  resourceIncentive: number;     // 要員側インセン金額
  /** ownerId に粗利、incentiveOwnerId にインセンを計上する */
  byOwner: { ownerId: number | null; incentiveOwnerId: number | null; side: "sales" | "resource"; profit: number; incentive: number }[];
}

/**
 * 粗利 = 売上 − 要員原価 − 支援費 − 追加原価
 * 案件側と要員側の自社担当で粗利を半分ずつ計上し、それぞれの率でインセンを出す。
 * 同じ人が両方の担当なら、その人に両方が入る。端数は案件側に寄せる。
 */
export function calcProfit(p: ProfitInput): ProfitResult {
  const gross = Math.round(p.sales - p.cost - p.supportFee - p.extraCost);
  const resourceSide = Math.floor(gross / 2);
  const salesSide = gross - resourceSide;
  const salesInc = Math.floor(Math.max(0, salesSide) * (p.salesRate || 0));
  const resourceInc = Math.floor(Math.max(0, resourceSide) * (p.resourceRate || 0));
  return {
    grossProfit: gross,
    salesSideProfit: salesSide,
    resourceSideProfit: resourceSide,
    salesIncentive: salesInc,
    resourceIncentive: resourceInc,
    byOwner: [
      { ownerId: p.salesOwnerId, incentiveOwnerId: p.salesIncentiveOwnerId ?? p.salesOwnerId, side: "sales", profit: salesSide, incentive: salesInc },
      { ownerId: p.resourceOwnerId, incentiveOwnerId: p.resourceIncentiveOwnerId ?? p.resourceOwnerId, side: "resource", profit: resourceSide, incentive: resourceInc },
    ],
  };
}

// ---------- 日付 ----------
export const pad = (n: number) => String(n).padStart(2, "0");

/** JST の今日 'YYYY-MM-DD' */
export function todayJST(now = new Date()): string {
  const d = new Date(now.getTime() + 9 * 3600 * 1000);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}
export const currentMonthJST = (now = new Date()) => todayJST(now).slice(0, 7);

export function addMonths(month: string, n: number): string {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`;
}

export function lastDay(month: string): number {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** month の day 日（31 以上や月末超えは末日） */
export function dayOf(month: string, day: number): string {
  return `${month}-${pad(Math.min(day, lastDay(month)))}`;
}

/** 支払いサイト：対象月末締め → offset ヶ月後の day 日 */
export function paymentDate(month: string, monthOffset: number, day: number): string {
  return dayOf(addMonths(month, monthOffset), day);
}

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(to) - Date.parse(from)) / 86400000);
}

/** 次回更新日＝案件側・要員側の契約終了日のうち早いほう */
export function nextRenewal(clientEnd?: string | null, resourceEnd?: string | null): string | null {
  const xs = [clientEnd, resourceEnd].filter(Boolean) as string[];
  return xs.length ? xs.sort()[0] : null;
}

export const yen = (n: number | null | undefined) =>
  n == null || Number.isNaN(n) ? "" : "¥" + Math.round(n).toLocaleString("ja-JP");
