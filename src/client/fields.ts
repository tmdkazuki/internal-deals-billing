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
      { key: "sales_owner_id", label: "案件担当（自社）", type: "user" },
      { key: "resource_company_id", label: "要員会社", type: "bp", hint: "一覧に無ければ「＋新しい要員会社を登録」" },
      { key: "resource_contact", label: "要員担当者（BP側）", hint: "要員会社を選ぶと、その会社の担当者が入ります" },
      { key: "engineer_id", label: "要員名", type: "engineer", hint: "一覧に無ければ「＋新しい要員を登録」" },
      { key: "resource_owner_id", label: "要員担当（自社）", type: "user" },
      { key: "commercial_flow", label: "商流", placeholder: "例：エンド → 元請 → 弊社 → BP" },
    ],
  },
  {
    title: "金額（月額）",
    note: "粗利＝売上 − 要員原価 − 支援費。案件側と要員側の自社担当で粗利を半分ずつ計上します。",
    fields: [
      { key: "price", label: "売上（単価）", type: "yen" },
      { key: "cost", label: "要員原価", type: "yen" },
      { key: "support_fee", label: "支援費金額", type: "yen" },
      { key: "support_fee_payee", label: "支援費支払先" },
      { key: "support_fee_pay_offset", label: "支払いサイト 支援費（支払）", type: "select", options: offsets },
      { key: "support_fee_pay_dom", label: "支援費 支払日", type: "select", options: days },
    ],
  },
  {
    title: "精算",
    note: "稼働時間が下限を下回る／上限を超えると控除・超過を自動計算します（単価未入力なら 単価÷時間 を10円未満切り捨て）。精算単位を入れると、不足は単位に切り上げて控除、超過は単位に切り捨てて加算します（例：30分単位で139.75h → 30分控除、180.75h → 30分超過）。「精算：固定」にすると、稼働時間にかかわらず単価のままです。",
    cols: 3,
    fields: [
      { key: "c_settle_lower", label: "案件側 精算下限(h)", type: "number" },
      { key: "c_settle_upper", label: "案件側 精算上限(h)", type: "number" },
      { key: "c_settle_unit", label: "案件側 精算単位（分）", type: "number", placeholder: "0〜90（例：30）", hint: "0・空欄なら丸めない" },
      { key: "c_under_rate", label: "案件側 控除単価", type: "yen" },
      { key: "c_over_rate", label: "案件側 超過単価", type: "yen" },
      { key: "c_settle_fixed", label: "案件側 精算：固定（幅に関係なく単価のまま）", type: "checkbox" },
      { key: "r_settle_lower", label: "要員側 精算下限(h)", type: "number" },
      { key: "r_settle_upper", label: "要員側 精算上限(h)", type: "number" },
      { key: "r_settle_unit", label: "要員側 精算単位（分）", type: "number", placeholder: "0〜90（例：30）", hint: "0・空欄なら丸めない" },
      { key: "r_under_rate", label: "要員側 控除単価", type: "yen" },
      { key: "r_over_rate", label: "要員側 超過単価", type: "yen" },
      { key: "r_settle_fixed", label: "要員側 精算：固定（幅に関係なく単価のまま）", type: "checkbox" },
    ],
  },
  {
    title: "支払いサイト",
    fields: [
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
      { key: "client_text_evidence", label: "テキストエビデンス", type: "textarea", placeholder: "メール・チャットでの合意内容など" },
    ],
  },
  {
    title: "要員側契約（弊社 ↔ BP・要員）",
    fields: [
      { key: "resource_contract_start", label: "個別契約 開始日", type: "date" },
      { key: "resource_contract_end", label: "個別契約 終了日", type: "date" },
      { key: "resource_text_evidence", label: "テキストエビデンス", type: "textarea" },
    ],
  },
  {
    title: "更新・条件・提出ルール",
    fields: [
      { key: "renewal_status", label: "更新対応", type: "select", options: ["未確認", "調整中", "継続", "終了"] },
      { key: "contract_docs_due", label: "契約書類完了期限", type: "date" },
      { key: "submit_rules", label: "提出先・提出ルール", type: "textarea" },
      { key: "other_conditions", label: "条件・その他条件", type: "textarea" },
      { key: "notes", label: "備考", type: "textarea" },
    ],
  },
  {
    title: "作業報告書・請求書の期限（毎月）",
    cols: 3,
    note: "対象月に対して「何ヶ月後の何日」かを選びます。「—」のままなら設定画面の既定（翌月◯日）を使います。時刻は任意です（入れると、その時刻を過ぎた時点で「期限超過」になります）。変更すると、まだ済んでいない月の期限も引き直します。",
    fields: [
      { key: "due_report_received_offset", label: "作業報告書の受領（要員側→弊社）", type: "select", options: offsets },
      { key: "due_report_received_day", label: "受領期限の日", type: "select", options: days },
      { key: "due_report_received_time", label: "受領期限の時刻", type: "time" },
      { key: "due_report_sent_offset", label: "作業報告書の送付（弊社→案件側）", type: "select", options: offsets },
      { key: "due_report_sent_day", label: "送付期限の日", type: "select", options: days },
      { key: "due_report_sent_time", label: "送付期限の時刻", type: "time" },
      { key: "due_bp_invoice_offset", label: "BP請求書の受領（BP→弊社）", type: "select", options: offsets },
      { key: "due_bp_invoice_day", label: "受領期限の日", type: "select", options: days },
      { key: "due_bp_invoice_time", label: "受領期限の時刻", type: "time" },
      { key: "due_client_invoice_offset", label: "顧客への請求書の送付", type: "select", options: offsets },
      { key: "due_client_invoice_day", label: "送付期限の日", type: "select", options: days },
      { key: "due_client_invoice_time", label: "送付期限の時刻", type: "time" },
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
    { key: "nda_required", label: "秘密保持契約書（NDA）が必要", type: "checkbox", hint: "外すと、NDA が無くても赤字になりません（基本契約書は常に必要）" },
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
