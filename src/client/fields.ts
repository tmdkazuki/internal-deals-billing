// 入力項目の定義（元表の列を用途ごとにまとめたもの）
import type { FieldGroup } from "./ui";

const days: [string, string][] = Array.from({ length: 31 }, (_, i) => [String(i + 1), i === 30 ? "末日" : `${i + 1}日`]);
const offsets: [string, string][] = [["0", "当月"], ["1", "翌月"], ["2", "翌々月"], ["3", "3ヶ月後"]];

export const DEAL_GROUPS: FieldGroup[] = [
  {
    title: "基本情報",
    fields: [
      { key: "project_name", label: "案件名", required: true, wide: true },
      { key: "code", label: "管理ID" },
      { key: "status", label: "状態", type: "select", options: [["planned", "予定"], ["active", "稼働中"], ["ended", "終了"]] },
      { key: "client_company_id", label: "案件会社", type: "client" },
      { key: "client_contact", label: "案件担当者（先方）" },
      { key: "engineer_id", label: "要員名", type: "engineer", hint: "要員所属（BP）は要員マスタから" },
      { key: "resource_contact", label: "要員担当者（BP側）", hint: "空欄なら要員マスタの担当者" },
      { key: "sales_owner_id", label: "案件担当（自社）", type: "user" },
      { key: "resource_owner_id", label: "要員担当（自社）", type: "user" },
      { key: "co_owner", label: "共同", placeholder: "共同で担当する人・会社" },
      { key: "commercial_flow", label: "商流", placeholder: "例：エンド → 元請 → 弊社 → BP" },
    ],
  },
  {
    title: "金額（月額）・インセンティブ",
    note: "粗利＝売上 − 要員原価 − 支援費。案件側と要員側の自社担当で粗利を半分ずつ計上し、それぞれの率でインセンを出します。",
    fields: [
      { key: "price", label: "売上（単価）", type: "yen" },
      { key: "cost", label: "要員原価", type: "yen" },
      { key: "support_fee", label: "支援費金額", type: "yen" },
      { key: "support_fee_payee", label: "支援費支払先" },
      { key: "support_fee_pay_day", label: "支援費支払日", placeholder: "例：翌月末" },
      { key: "incentive_pay_lag", label: "報酬支払月（対象月の）", type: "select", options: [["0", "当月"], ["1", "翌月"], ["2", "翌々月"], ["3", "3ヶ月後"]] },
      { key: "sales_incentive_owner_id", label: "案件側インセン担当", type: "user", minRole: "manager", hint: "空欄なら案件担当" },
      { key: "sales_incentive_rate", label: "案件側インセン率", type: "percent", minRole: "manager" },
      { key: "resource_incentive_owner_id", label: "要員側インセン担当", type: "user", minRole: "manager", hint: "空欄なら要員担当" },
      { key: "resource_incentive_rate", label: "要員側インセン率", type: "percent", minRole: "manager" },
    ],
  },
  {
    title: "精算・支払いサイト",
    note: "稼働時間が下限を下回る／上限を超えると控除・超過を自動計算します（単価未入力なら 単価÷時間 を10円未満切り捨て）。",
    fields: [
      { key: "c_settle_lower", label: "案件側 精算下限(h)", type: "number" },
      { key: "c_settle_upper", label: "案件側 精算上限(h)", type: "number" },
      { key: "c_under_rate", label: "案件側 控除単価", type: "yen" },
      { key: "c_over_rate", label: "案件側 超過単価", type: "yen" },
      { key: "r_settle_lower", label: "要員側 精算下限(h)", type: "number" },
      { key: "r_settle_upper", label: "要員側 精算上限(h)", type: "number" },
      { key: "r_under_rate", label: "要員側 控除単価", type: "yen" },
      { key: "r_over_rate", label: "要員側 超過単価", type: "yen" },
      { key: "client_pay_month_offset", label: "支払いサイト 案件側（入金）", type: "select", options: offsets },
      { key: "client_pay_day", label: "入金日", type: "select", options: days },
      { key: "resource_pay_month_offset", label: "支払いサイト 要員側（支払）", type: "select", options: offsets },
      { key: "resource_pay_day", label: "支払日", type: "select", options: days },
    ],
  },
  {
    title: "案件側契約（案件会社 ↔ 弊社）",
    note: "基本契約書・秘密保持契約書は「書類」から取引先ごとに登録します。",
    fields: [
      { key: "client_contract_start", label: "個別契約 開始日", type: "date" },
      { key: "client_contract_end", label: "個別契約 終了日", type: "date" },
      { key: "client_renewal_date", label: "案件側更新日（意思確認期限）", type: "date" },
      { key: "client_order_received_at", label: "注文書受領日（案件側→弊社）", type: "date" },
      { key: "client_text_evidence", label: "テキストエビデンス", type: "textarea", placeholder: "メール・チャットでの合意内容など" },
    ],
  },
  {
    title: "要員側契約（弊社 ↔ BP・要員）",
    fields: [
      { key: "resource_contract_start", label: "個別契約 開始日", type: "date" },
      { key: "resource_contract_end", label: "個別契約 終了日", type: "date" },
      { key: "resource_renewal_date", label: "要員側更新日（意思確認期限）", type: "date" },
      { key: "resource_order_sent_at", label: "注文書送付日（弊社→BP・要員側）", type: "date" },
      { key: "resource_text_evidence", label: "テキストエビデンス", type: "textarea" },
    ],
  },
  {
    title: "更新・条件・提出ルール",
    fields: [
      { key: "renewal_status", label: "更新対応", type: "select", options: ["未確認", "調整中", "継続", "終了"] },
      { key: "contract_docs_due", label: "契約書類完了期限", type: "date" },
      { key: "report_send_required", label: "作業報告書を案件側へ送付する", type: "checkbox" },
      { key: "report_send_condition", label: "報告書送付の条件（必要時のみ）" },
      { key: "submit_rules", label: "提出先・提出ルール", type: "textarea" },
      { key: "other_conditions", label: "条件・その他条件", type: "textarea" },
      { key: "notes", label: "備考", type: "textarea" },
    ],
  },
  {
    title: "元表との照合（移行用）",
    fields: [{ key: "source_ref", label: "元表No.・元表行・担当根拠", wide: true }],
  },
];

export const FOLLOW_FIELDS: FieldGroup[] = [
  {
    title: "連絡・記録",
    fields: [
      { key: "owner_id", label: "担当（自社）", type: "user" },
      { key: "contact_person", label: "連絡先（先方）" },
      { key: "contact_due", label: "連絡期限", type: "date" },
      { key: "contacted_at", label: "連絡済（日付）", type: "date" },
      { key: "record_due", label: "記録期限", type: "date" },
      { key: "recorded_at", label: "記録済（日付）", type: "date" },
    ],
  },
  {
    title: "ヒアリング内容",
    fields: [
      { key: "duties", label: "担当業務", type: "textarea" },
      { key: "headcount_plan", label: "増員予定" },
      { key: "commercial_flow", label: "商流" },
      { key: "phase", label: "フェーズ" },
      { key: "market_price", label: "市場感・単価" },
      { key: "budget_kpi", label: "予算・KGI/KPI" },
      { key: "impression", label: "所感", type: "textarea" },
      { key: "notes", label: "備考", type: "textarea" },
    ],
  },
];

export const HEARING_STATUSES = ["ヒアリング中", "提案中", "面談調整", "面談済", "成約", "見送り"];
export const HEARING_GROUPS: FieldGroup[] = [
  {
    title: "概要",
    fields: [
      { key: "title", label: "件名（案件名）", required: true, wide: true },
      { key: "kind", label: "種別", type: "select", options: [["project", "案件（顧客から）"], ["engineer", "要員（BPから）"]] },
      { key: "status", label: "状況", type: "select", options: HEARING_STATUSES },
      { key: "company_id", label: "会社（登録済み）", type: "client" },
      { key: "company_name", label: "会社名（未登録なら）", hint: "案件化のときに取引先を自動登録します" },
      { key: "contact", label: "先方担当者" },
      { key: "owner_id", label: "担当（自社）", type: "user" },
    ],
  },
  {
    title: "業務内容",
    fields: [
      { key: "background", label: "背景・目的（なぜ人が必要か）", type: "textarea" },
      { key: "description", label: "業務内容", type: "textarea" },
      { key: "skills_required", label: "必須スキル", type: "textarea" },
      { key: "skills_nice", label: "尚可スキル", type: "textarea" },
      { key: "headcount", label: "募集人数", type: "number" },
      { key: "start_date", label: "開始時期", type: "date" },
      { key: "period", label: "期間", placeholder: "例：長期（3ヶ月更新）" },
      { key: "location", label: "勤務地" },
      { key: "remote", label: "リモート", type: "select", options: ["フルリモート", "一部リモート", "常駐", "応相談"] },
    ],
  },
  {
    title: "条件",
    fields: [
      { key: "price_min", label: "単価（下限）", type: "yen" },
      { key: "price_max", label: "単価（上限）", type: "yen" },
      { key: "settlement", label: "精算幅", placeholder: "例：140-180h" },
      { key: "payment_site", label: "支払いサイト", placeholder: "例：月末締め翌月末払い" },
      { key: "commercial_flow", label: "商流" },
      { key: "interviews", label: "面談回数" },
      { key: "restrictions", label: "制約（外国籍・年齢・個人事業主可否など）", type: "textarea" },
    ],
  },
  {
    title: "営業情報",
    fields: [
      { key: "decision_maker", label: "決裁者・決め方" },
      { key: "competitors", label: "競合・他社の動き" },
      { key: "budget_kpi", label: "予算・KGI/KPI", type: "textarea" },
      { key: "next_action", label: "次のアクション" },
      { key: "next_action_date", label: "次アクション期限", type: "date" },
      { key: "notes", label: "メモ", type: "textarea" },
    ],
  },
];

export const COMPANY_GROUPS: FieldGroup[] = [{
  title: "取引先",
  fields: [
    { key: "name", label: "会社名", required: true },
    { key: "kind", label: "区分", type: "select", options: [["client", "案件会社（顧客）"], ["bp", "要員所属（BP）"], ["both", "両方"]] },
    { key: "contact_name", label: "担当者" },
    { key: "contact_email", label: "担当者メール", type: "email" },
    { key: "contact_phone", label: "電話" },
    { key: "billing_to", label: "請求書の宛名", placeholder: "空欄なら会社名" },
    { key: "billing_email", label: "請求書の送付先メール", type: "email" },
    { key: "address", label: "住所", type: "textarea" },
    { key: "notes", label: "備考", type: "textarea" },
  ],
}];

export const ENGINEER_GROUPS: FieldGroup[] = [{
  title: "要員",
  fields: [
    { key: "name", label: "要員名", required: true },
    { key: "company_id", label: "要員所属", type: "company", hint: "空欄＝自社所属" },
    { key: "contact_name", label: "要員担当者（所属先）" },
    { key: "contact_email", label: "担当者メール", type: "email" },
    { key: "skills", label: "スキル", type: "textarea" },
    { key: "notes", label: "備考", type: "textarea" },
  ],
}];

export const DOC_TYPES = ["基本契約書", "秘密保持契約書", "個別契約書", "注文書", "注文請書", "作業報告書", "請求書（BP）", "その他"];
