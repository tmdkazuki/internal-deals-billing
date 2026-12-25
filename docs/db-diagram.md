# DB図（テーブル定義）— SES管理

| 項目 | 内容 |
|---|---|
| 版 | 1.5（マイグレーション 0001〜0008 適用後） |
| 作成日 | 2026-12-20 |
| DB | Cloudflare D1（SQLite） |
| 関連資料 | [要件定義書](requirements.md)／[基本設計書](basic-design.md)／[ER図](er-diagram.md) |

物理的なテーブル・列・キーの図と定義です。業務の言葉でのつながりは [ER図](er-diagram.md) を見てください。
この資料の図と表は、実際のデータベースの構造から作っています。

- 画像：[db-diagram.svg](images/db-diagram.svg)（拡大して見られます）／[db-diagram.png](images/db-diagram.png)
- 記号：`PK` 主キー、`FK` 外部キー、`UK` 一意。線の `||` は必ず1、`|o` は0か1、`o{` は0以上

![DB図](images/db-diagram.svg)

## 1. テーブル一覧

| No | テーブル | 日本語名 | 概要 |
|---|---|---|---|
| 1 | [users](#users) | ユーザー | アプリを使う人。権限・パスワード・2段階認証・インセンティブの個人の率を持つ。削除はせず active=0 で無効化する。 |
| 2 | [sessions](#sessions) | セッション | ログイン中の状態。Cookie のトークンの SHA-256 を主キーにする。12時間で失効。 |
| 3 | [invites](#invites) | 招待 | 経営メンバーが発行する招待。トークンはハッシュで保存。7日間・1回限り。 |
| 4 | [password_resets](#password_resets) | パスワード再設定 | 再設定リンク。トークンはハッシュで保存。1時間・1回限り。 |
| 5 | [companies](#companies) | 取引先 | 案件会社（顧客）と BP（要員会社）。請求書の送付先・宛名を持つ。 |
| 6 | [engineers](#engineers) | 要員 | 案件に入る人。所属会社が空欄なら自社の要員。 |
| 7 | [deals](#deals) | 案件 | 1要員×1案件（アサイン）。金額・精算・支払いサイト・契約・担当・インセンティブの設定を持つ。 |
| 8 | [monthly](#monthly) | 月次 | 1案件×1か月の実績（稼働時間・精算後金額）と経理書類の進み具合。(deal_id, month) で一意。 |
| 9 | [followups](#followups) | フォロー | 1案件×1か月×（案件側／要員側）の連絡と記録。(deal_id, month, side) で一意。 |
| 10 | [documents](#documents) | 契約書類 | 契約書類のメタ情報。ファイル本体は R2 に置き、r2_key で参照する。 |
| 11 | [invoices](#invoices) | 請求書 | 顧客への請求書。取引先×対象月で作る。状態は draft → issued → sent → paid（または void）。 |
| 12 | [invoice_items](#invoice_items) | 請求明細 | 請求書の明細。月次行1件から1行を作る。 |
| 13 | [deleted_deals](#deleted_deals) | 削除した案件 | 削除した案件のスナップショット（案件・月次・フォロー・書類ID の JSON）。30日間保持し、期限を過ぎたら毎朝の処理で消す。 |
| 14 | [hearings](#hearings) | ヒアリング（未使用） | 当初のヒアリング管理用。画面からは外しており、現在は使っていない。 |
| 15 | [settings](#settings) | 設定 | キーと値の組。自社情報・請求書・期限・アラート・メール・インセンティブの既定値。 |
| 16 | [audit_logs](#audit_logs) | 操作ログ | 誰が・いつ・何をしたか。消さない。 |

## 2. 図（Mermaid）

GitHub ではこのコードがそのまま図として表示されます。

```mermaid
erDiagram
  users ||--o{ sessions : "user_id"
  users |o--o{ invites : "created_by"
  users ||--o{ password_resets : "user_id"
  companies |o--o{ engineers : "company_id"
  users |o--o{ deals : "created_by"
  users |o--o{ deals : "resource_incentive_owner_id"
  users |o--o{ deals : "sales_incentive_owner_id"
  users |o--o{ deals : "resource_owner_id"
  users |o--o{ deals : "sales_owner_id"
  engineers |o--o{ deals : "engineer_id"
  companies |o--o{ deals : "client_company_id"
  invoices |o--o{ monthly : "invoice_id"
  deals ||--o{ monthly : "deal_id"
  users |o--o{ followups : "owner_id"
  deals ||--o{ followups : "deal_id"
  users |o--o{ documents : "uploaded_by"
  deals |o--o{ documents : "deal_id"
  companies |o--o{ documents : "company_id"
  users |o--o{ invoices : "created_by"
  users |o--o{ invoices : "issued_by"
  companies ||--o{ invoices : "company_id"
  monthly |o--o{ invoice_items : "monthly_id"
  deals |o--o{ invoice_items : "deal_id"
  invoices ||--o{ invoice_items : "invoice_id"
  users |o--o{ deleted_deals : "deleted_by"
  deals |o--o{ hearings : "deal_id"
  users |o--o{ hearings : "owner_id"
  companies |o--o{ hearings : "company_id"
  users {
    integer id PK "ユーザーID"
    text email UK "メールアドレス（ログインID）"
    text name "氏名"
    text role "権限 member/manager/executive"
    text password_hash "パスワードのハッシュ（PBKDF2）"
    text password_salt "ソルト"
    text totp_secret "2段階認証の秘密鍵"
    integer totp_enabled "2段階認証の登録済み"
    integer totp_last_step "最後に使ったコードの時刻ステップ（再利用防止）"
    integer active "有効（0=無効化）"
    integer failed_attempts "連続失敗回数"
    text locked_until "ロック解除日時"
    text created_at "作成日時"
    real incentive_sales_rate "個人のインセン率（案件側）"
    real incentive_resource_rate "個人のインセン率（要員側）"
  }
  sessions {
    text id PK,UK "トークンの SHA-256"
    integer user_id FK "ユーザー"
    integer mfa_passed "2段階認証済み"
    text expires_at "有効期限"
    text ip "IP"
    text user_agent "ブラウザ"
    text created_at "作成日時"
  }
  invites {
    text token_hash PK,UK "トークンのハッシュ"
    text email "招待先"
    text name "氏名"
    text role "権限"
    text expires_at "有効期限"
    text used_at "使用日時"
    integer created_by FK "招待した人"
    text created_at "作成日時"
  }
  password_resets {
    text token_hash PK,UK "トークンのハッシュ"
    integer user_id FK "ユーザー"
    text expires_at "有効期限"
    text used_at "使用日時"
  }
  companies {
    integer id PK "取引先ID"
    text name "会社名"
    text kind "種別 client/bp/both"
    text address "住所"
    text contact_name "担当者"
    text contact_email "担当者メール"
    text contact_phone "電話"
    text billing_email "請求書の送付先"
    text billing_to "請求書の宛名（御中）"
    text notes "備考"
    text created_at "作成日時"
    text updated_at "更新日時"
    integer nda_required "秘密保持契約書が必要（1=必要）"
  }
  engineers {
    integer id PK "要員ID"
    text name "要員名"
    integer company_id FK "要員所属（NULL=自社）"
    text contact_name "要員担当者（BP側）"
    text contact_email "連絡先メール"
    text skills "スキル"
    text notes "備考"
    text created_at "作成日時"
    text updated_at "更新日時"
  }
  deals {
    integer id PK "案件ID"
    text code "管理ID"
    text status "状態 planned/active/ended"
    text project_name "案件名"
    integer client_company_id FK "案件会社"
    text client_contact "案件担当者（先方）"
    integer engineer_id FK "要員"
    text resource_contact "要員担当者（BP側・上書き用）"
    integer sales_owner_id FK "案件担当（自社）"
    integer resource_owner_id FK "要員担当（自社）"
    text co_owner "共同（未使用）"
    text commercial_flow "商流"
    integer price "売上（単価）"
    integer cost "要員原価"
    integer support_fee "支援費金額"
    text support_fee_payee "支援費支払先"
    text support_fee_pay_day "旧：支援費支払日（文字列、未使用）"
    integer sales_incentive_owner_id FK "案件側インセン担当（NULL=案件担当）"
    real sales_incentive_rate "旧：案件側インセン率（0002で上書き列へ移行、未使用）"
    integer resource_incentive_owner_id FK "要員側インセン担当（NULL=要員担当）"
    real resource_incentive_rate "旧：要員側インセン率（未使用）"
    integer incentive_pay_lag "報酬支払月（対象月の何ヶ月後か）"
    real c_settle_lower "案件側 精算下限（時間）"
    real c_settle_upper "案件側 精算上限"
    integer c_under_rate "案件側 控除単価（空=自動）"
    integer c_over_rate "案件側 超過単価（空=自動）"
    real r_settle_lower "要員側 精算下限"
    real r_settle_upper "要員側 精算上限"
    integer r_under_rate "要員側 控除単価"
    integer r_over_rate "要員側 超過単価"
    integer c_settle_unit "案件側 精算単位（分）"
    integer c_settle_fixed "案件側 精算：固定"
    integer r_settle_unit "要員側 精算単位（分）"
    integer r_settle_fixed "要員側 精算：固定"
    integer client_pay_month_offset "案件側 入金サイト（何ヶ月後）"
    integer client_pay_day "案件側 入金日（31=末日）"
    integer resource_pay_month_offset "要員側 支払サイト（何ヶ月後）"
    integer resource_pay_day "要員側 支払日（31=末日）"
    text client_contract_start "案件側 契約開始"
    text client_contract_end "案件側 契約終了"
    text client_renewal_date "案件側更新日（未使用）"
    text client_order_received_at "注文書受領（未使用）"
    text client_text_evidence "テキストエビデンス"
    text resource_contract_start "要員側 契約開始"
    text resource_contract_end "要員側 契約終了"
    text resource_renewal_date "要員側 更新日（未使用）"
    text resource_order_sent_at "注文書送付（未使用）"
    text resource_text_evidence "要員側 テキストエビデンス"
    text renewal_status "更新対応（未確認/調整中/継続/終了）"
    text contract_docs_due "契約書類完了期限"
    text submit_rules "提出先・提出ルール"
    integer report_send_required "報告書送付の要否（未使用・常に必要）"
    text report_send_condition "報告書送付の条件（未使用）"
    text other_conditions "条件・その他条件"
    text source_ref "元表No./元表行（移行時の照合用）"
    text notes "備考"
    text created_at "作成日時"
    text updated_at "更新日時"
    real sales_incentive_rate_override "案件側インセン率の上書き（空=個人→既定）"
    real resource_incentive_rate_override "要員側インセン率の上書き"
    integer support_fee_pay_offset "支援費 支払サイト（何ヶ月後）"
    integer support_fee_pay_dom "支援費 支払日（31=末日）"
    integer created_by FK "登録者（メンバーの削除可否に使う）"
    integer due_report_received_offset "作業報告書の受領期限（何ヶ月後・空=既定）"
    integer due_report_received_day "作業報告書の受領期限の日（31=末日・空=既定）"
    text due_report_received_time "作業報告書の受領期限の時刻 HH:MM（空=指定なし）"
    integer due_report_sent_offset "作業報告書の送付期限（何ヶ月後・空=既定）"
    integer due_report_sent_day "作業報告書の送付期限の日（31=末日・空=既定）"
    text due_report_sent_time "作業報告書の送付期限の時刻 HH:MM（空=指定なし）"
    integer due_bp_invoice_offset "BP請求書の受領期限（何ヶ月後・空=既定）"
    integer due_bp_invoice_day "BP請求書の受領期限の日（31=末日・空=既定）"
    text due_bp_invoice_time "BP請求書の受領期限の時刻 HH:MM（空=指定なし）"
    integer due_client_invoice_offset "顧客請求書の送付期限（何ヶ月後・空=既定）"
    integer due_client_invoice_day "顧客請求書の送付期限の日（31=末日・空=既定）"
    text due_client_invoice_time "顧客請求書の送付期限の時刻 HH:MM（空=指定なし）"
  }
  monthly {
    integer id PK "月次ID"
    integer deal_id FK "案件"
    text month "対象月 YYYY-MM"
    real work_hours "稼働時間"
    integer sales_amount "精算後売上（NULL=自動計算）"
    integer cost_amount "精算後原価（NULL=自動計算）"
    integer extra_cost "追加原価"
    integer support_fee "NULL=案件の支援費"
    text incentive_pay_month "報酬支払月（予定・調整）"
    text report_received_at "作業報告書 受領日"
    text report_received_due "作業報告書 受領期限"
    text report_sent_at "作業報告書 送付日"
    text report_sent_due "作業報告書 送付期限"
    text bp_invoice_received_at "BP請求書 受領日"
    text bp_invoice_due "BP請求書 受領期限"
    text client_invoice_sent_at "顧客請求書 送付日"
    text client_invoice_due "顧客請求書 送付期限"
    integer invoice_id FK "載せた請求書"
    integer confirmed "入力確認"
    text notes "備考"
    text updated_at "更新日時"
    text report_received_due_time "作業報告書 受領期限の時刻"
    text report_sent_due_time "作業報告書 送付期限の時刻"
    text bp_invoice_due_time "BP請求書 受領期限の時刻"
    text client_invoice_due_time "顧客請求書 送付期限の時刻"
  }
  followups {
    integer id PK "フォローID"
    integer deal_id FK "案件"
    text month "対象月"
    text side "client=案件側 / resource=要員側"
    integer owner_id FK "担当（自社）"
    text contact_person "連絡先（先方）"
    text contact_due "連絡期限"
    text contacted_at "連絡日"
    text record_due "記録期限"
    text recorded_at "記録日"
    text duties "担当業務"
    text headcount_plan "増員予定"
    text commercial_flow "商流"
    text phase "フェーズ"
    text market_price "市場感・単価"
    text budget_kpi "予算・KGI/KPI"
    text impression "所感"
    text notes "備考"
    text updated_at "更新日時"
  }
  documents {
    integer id PK "書類ID"
    text doc_type "基本契約書/秘密保持契約書/個別契約書/注文書/注文請書/作業報告書/その他"
    text side "client / resource"
    integer company_id FK "取引先"
    integer deal_id FK "案件（削除時は NULL）"
    text status "未着手/送付済/締結済/失効"
    text signed_date "締結日"
    text valid_from "有効期間 開始"
    text valid_to "有効期間 終了"
    text r2_key "R2 のキー"
    text filename "ファイル名"
    text content_type "MIME タイプ"
    integer size "サイズ（バイト）"
    text notes "備考"
    integer uploaded_by FK "登録者"
    text created_at "作成日時"
    text sent_at "メール送付日時"
    text sent_to "送付先（手動送付なら「（手動送付）」）"
  }
  invoices {
    integer id PK "請求書ID"
    text number UK "請求書番号 INV-YYYYMM-001"
    integer company_id FK "請求先"
    text month "対象月"
    text issue_date "発行日"
    text due_date "支払期限"
    text subject "件名"
    integer subtotal "小計"
    integer tax "消費税"
    integer total "合計"
    text status "draft/issued/sent/paid/void"
    text issued_at "発行日時"
    integer issued_by FK "発行した人"
    text sent_at "送付日時"
    text sent_to "送付先"
    text paid_at "入金日"
    text notes "備考"
    integer created_by FK "作成した人"
    text created_at "作成日時"
  }
  invoice_items {
    integer id PK "明細ID"
    integer invoice_id FK "請求書"
    integer deal_id FK "案件"
    integer monthly_id FK "月次"
    text description "品目"
    real quantity "数量"
    text unit "単位"
    integer unit_price "単価"
    integer amount "金額"
    integer sort "並び順"
  }
  deleted_deals {
    integer id PK "ゴミ箱ID"
    integer deal_id "元の案件ID（復元時に同じIDで戻す）"
    text project_name "案件名（一覧表示用）"
    text client_name "案件会社名"
    text engineer_name "要員名"
    integer sales_owner_id "案件担当（表示範囲の判定用）"
    integer resource_owner_id "要員担当（同上）"
    integer created_by "登録者（同上）"
    text snapshot "案件・月次・フォロー・紐づく書類IDの JSON"
    integer deleted_by FK "削除した人"
    text deleted_at "削除日時"
    text expires_at "復元期限（削除の30日後）"
  }
  hearings {
    integer id PK "ID"
    text kind "project / engineer"
    text status "状態"
    text title "件名"
    integer company_id FK "取引先"
    text company_name
    text contact
    integer owner_id FK "担当"
    text background "背景・目的"
    text description "業務内容"
    text skills_required
    text skills_nice
    integer headcount
    text start_date
    text period
    text location
    text remote
    integer price_min
    integer price_max
    text settlement "精算幅"
    text payment_site
    text commercial_flow
    text interviews "面談回数"
    text restrictions "外国籍・年齢・個人事業主可否など"
    text decision_maker
    text competitors
    text budget_kpi
    text next_action
    text next_action_date
    text notes
    integer deal_id FK "案件化した案件"
    text created_at
    text updated_at
  }
  settings {
    text key PK,UK "設定キー"
    text value "値"
  }
  audit_logs {
    integer id PK "ログID"
    integer user_id "操作した人（自動処理は NULL）"
    text action "操作 例 deal.delete"
    text entity "対象テーブル"
    integer entity_id "対象ID"
    text detail "内容（JSON）"
    text ip "IP"
    text created_at "日時（UTC）"
  }
```

## 3. テーブル定義

日付・日時は文字列（TEXT）で持ちます。日付は `YYYY-MM-DD`、月は `YYYY-MM`、`created_at` などの日時は UTC の `YYYY-MM-DD HH:MM:SS` です。金額は円の整数、率は小数（0.1＝10%）です。

### <a id="users"></a>users（ユーザー）

アプリを使う人。権限・パスワード・2段階認証・インセンティブの個人の率を持つ。削除はせず active=0 で無効化する。

| 列 | 型 | PK | NOT NULL | 既定値 | 参照先 | 説明 |
|---|---|:-:|:-:|---|---|---|
| id | INTEGER | ○ | ○ |  |  | ユーザーID |
| email | TEXT |  | ○ |  |  | メールアドレス（ログインID） |
| name | TEXT |  | ○ |  |  | 氏名 |
| role | TEXT |  | ○ |  |  | 権限 member/manager/executive |
| password_hash | TEXT |  |  |  |  | パスワードのハッシュ（PBKDF2） |
| password_salt | TEXT |  |  |  |  | ソルト |
| totp_secret | TEXT |  |  |  |  | 2段階認証の秘密鍵 |
| totp_enabled | INTEGER |  | ○ | 0 |  | 2段階認証の登録済み |
| totp_last_step | INTEGER |  | ○ | 0 |  | 最後に使ったコードの時刻ステップ（再利用防止） |
| active | INTEGER |  | ○ | 1 |  | 有効（0=無効化） |
| failed_attempts | INTEGER |  | ○ | 0 |  | 連続失敗回数 |
| locked_until | TEXT |  |  |  |  | ロック解除日時 |
| created_at | TEXT |  | ○ | datetime('now') |  | 作成日時 |
| incentive_sales_rate | REAL |  |  |  |  | 個人のインセン率（案件側） |
| incentive_resource_rate | REAL |  |  |  |  | 個人のインセン率（要員側） |

### <a id="sessions"></a>sessions（セッション）

ログイン中の状態。Cookie のトークンの SHA-256 を主キーにする。12時間で失効。

| 列 | 型 | PK | NOT NULL | 既定値 | 参照先 | 説明 |
|---|---|:-:|:-:|---|---|---|
| id | TEXT | ○ | ○ |  |  | トークンの SHA-256 |
| user_id | INTEGER |  | ○ |  | → users.id | ユーザー |
| mfa_passed | INTEGER |  | ○ | 0 |  | 2段階認証済み |
| expires_at | TEXT |  | ○ |  |  | 有効期限 |
| ip | TEXT |  |  |  |  | IP |
| user_agent | TEXT |  |  |  |  | ブラウザ |
| created_at | TEXT |  | ○ | datetime('now') |  | 作成日時 |

### <a id="invites"></a>invites（招待）

経営メンバーが発行する招待。トークンはハッシュで保存。7日間・1回限り。

| 列 | 型 | PK | NOT NULL | 既定値 | 参照先 | 説明 |
|---|---|:-:|:-:|---|---|---|
| token_hash | TEXT | ○ | ○ |  |  | トークンのハッシュ |
| email | TEXT |  | ○ |  |  | 招待先 |
| name | TEXT |  | ○ |  |  | 氏名 |
| role | TEXT |  | ○ |  |  | 権限 |
| expires_at | TEXT |  | ○ |  |  | 有効期限 |
| used_at | TEXT |  |  |  |  | 使用日時 |
| created_by | INTEGER |  |  |  | → users.id | 招待した人 |
| created_at | TEXT |  | ○ | datetime('now') |  | 作成日時 |

### <a id="password_resets"></a>password_resets（パスワード再設定）

再設定リンク。トークンはハッシュで保存。1時間・1回限り。

| 列 | 型 | PK | NOT NULL | 既定値 | 参照先 | 説明 |
|---|---|:-:|:-:|---|---|---|
| token_hash | TEXT | ○ | ○ |  |  | トークンのハッシュ |
| user_id | INTEGER |  | ○ |  | → users.id | ユーザー |
| expires_at | TEXT |  | ○ |  |  | 有効期限 |
| used_at | TEXT |  |  |  |  | 使用日時 |

### <a id="companies"></a>companies（取引先）

案件会社（顧客）と BP（要員会社）。請求書の送付先・宛名を持つ。

| 列 | 型 | PK | NOT NULL | 既定値 | 参照先 | 説明 |
|---|---|:-:|:-:|---|---|---|
| id | INTEGER | ○ | ○ |  |  | 取引先ID |
| name | TEXT |  | ○ |  |  | 会社名 |
| kind | TEXT |  | ○ | 'client' |  | 種別 client/bp/both |
| address | TEXT |  |  |  |  | 住所 |
| contact_name | TEXT |  |  |  |  | 担当者 |
| contact_email | TEXT |  |  |  |  | 担当者メール |
| contact_phone | TEXT |  |  |  |  | 電話 |
| billing_email | TEXT |  |  |  |  | 請求書の送付先 |
| billing_to | TEXT |  |  |  |  | 請求書の宛名（御中） |
| notes | TEXT |  |  |  |  | 備考 |
| created_at | TEXT |  | ○ | datetime('now') |  | 作成日時 |
| updated_at | TEXT |  | ○ | datetime('now') |  | 更新日時 |
| nda_required | INTEGER |  | ○ | 1 |  | 秘密保持契約書（NDA）が必要か（1=必要, 0=不要）。基本契約書は常に必要 |

### <a id="engineers"></a>engineers（要員）

案件に入る人。所属会社が空欄なら自社の要員。

| 列 | 型 | PK | NOT NULL | 既定値 | 参照先 | 説明 |
|---|---|:-:|:-:|---|---|---|
| id | INTEGER | ○ | ○ |  |  | 要員ID |
| name | TEXT |  | ○ |  |  | 要員名 |
| company_id | INTEGER |  |  |  | → companies.id | 要員所属（NULL=自社） |
| contact_name | TEXT |  |  |  |  | 要員担当者（BP側） |
| contact_email | TEXT |  |  |  |  | 連絡先メール |
| skills | TEXT |  |  |  |  | スキル |
| notes | TEXT |  |  |  |  | 備考 |
| created_at | TEXT |  | ○ | datetime('now') |  | 作成日時 |
| updated_at | TEXT |  | ○ | datetime('now') |  | 更新日時 |

### <a id="deals"></a>deals（案件）

1要員×1案件（アサイン）。金額・精算・支払いサイト・契約・担当・インセンティブの設定を持つ。

| 列 | 型 | PK | NOT NULL | 既定値 | 参照先 | 説明 |
|---|---|:-:|:-:|---|---|---|
| id | INTEGER | ○ | ○ |  |  | 案件ID |
| code | TEXT |  |  |  |  | 管理ID |
| status | TEXT |  | ○ | 'active' |  | 状態 planned/active/ended |
| project_name | TEXT |  | ○ |  |  | 案件名 |
| client_company_id | INTEGER |  |  |  | → companies.id | 案件会社 |
| client_contact | TEXT |  |  |  |  | 案件担当者（先方） |
| engineer_id | INTEGER |  |  |  | → engineers.id | 要員 |
| resource_contact | TEXT |  |  |  |  | 要員担当者（BP側・上書き用） |
| sales_owner_id | INTEGER |  |  |  | → users.id | 案件担当（自社） |
| resource_owner_id | INTEGER |  |  |  | → users.id | 要員担当（自社） |
| co_owner | TEXT |  |  |  |  | 共同（未使用。画面から削除済み） |
| commercial_flow | TEXT |  |  |  |  | 商流 |
| price | INTEGER |  | ○ | 0 |  | 売上（単価） |
| cost | INTEGER |  | ○ | 0 |  | 要員原価 |
| support_fee | INTEGER |  | ○ | 0 |  | 支援費金額 |
| support_fee_payee | TEXT |  |  |  |  | 支援費支払先 |
| support_fee_pay_day | TEXT |  |  |  |  | 旧：支援費支払日（文字列、未使用） |
| sales_incentive_owner_id | INTEGER |  |  |  | → users.id | 案件側インセン担当（NULL=案件担当） |
| sales_incentive_rate | REAL |  | ○ | 0 |  | 旧：案件側インセン率（0002で上書き列へ移行、未使用） |
| resource_incentive_owner_id | INTEGER |  |  |  | → users.id | 要員側インセン担当（NULL=要員担当） |
| resource_incentive_rate | REAL |  | ○ | 0 |  | 旧：要員側インセン率（未使用） |
| incentive_pay_lag | INTEGER |  | ○ | 1 |  | 報酬支払月（対象月の何ヶ月後か） |
| c_settle_lower | REAL |  |  |  |  | 案件側 精算下限（時間） |
| c_settle_upper | REAL |  |  |  |  | 案件側 精算上限 |
| c_under_rate | INTEGER |  |  |  |  | 案件側 控除単価（空=自動） |
| c_over_rate | INTEGER |  |  |  |  | 案件側 超過単価（空=自動） |
| r_settle_lower | REAL |  |  |  |  | 要員側 精算下限 |
| r_settle_upper | REAL |  |  |  |  | 要員側 精算上限 |
| r_under_rate | INTEGER |  |  |  |  | 要員側 控除単価 |
| r_over_rate | INTEGER |  |  |  |  | 要員側 超過単価 |
| c_settle_unit | INTEGER |  |  |  |  | 案件側 精算単位（分、0〜90。空欄・0なら丸めない） |
| c_settle_fixed | INTEGER |  | ○ | 0 |  | 案件側 精算：固定（1なら稼働時間に関係なく単価のまま） |
| r_settle_unit | INTEGER |  |  |  |  | 要員側 精算単位（分） |
| r_settle_fixed | INTEGER |  | ○ | 0 |  | 要員側 精算：固定 |
| client_pay_month_offset | INTEGER |  | ○ | 1 |  | 案件側 入金サイト（何ヶ月後） |
| client_pay_day | INTEGER |  | ○ | 31 |  | 案件側 入金日（31=末日） |
| resource_pay_month_offset | INTEGER |  | ○ | 1 |  | 要員側 支払サイト（何ヶ月後） |
| resource_pay_day | INTEGER |  | ○ | 31 |  | 要員側 支払日（31=末日） |
| client_contract_start | TEXT |  |  |  |  | 案件側 契約開始 |
| client_contract_end | TEXT |  |  |  |  | 案件側 契約終了 |
| client_renewal_date | TEXT |  |  |  |  | 案件側更新日（未使用。次回更新日に統一） |
| client_order_received_at | TEXT |  |  |  |  | 注文書受領（未使用。注文書・個別契約書の登録で判定） |
| client_text_evidence | TEXT |  |  |  |  | テキストエビデンス |
| resource_contract_start | TEXT |  |  |  |  | 要員側 契約開始 |
| resource_contract_end | TEXT |  |  |  |  | 要員側 契約終了 |
| resource_renewal_date | TEXT |  |  |  |  | 要員側 更新日（未使用。次回更新日に統一） |
| resource_order_sent_at | TEXT |  |  |  |  | 注文書送付（未使用。注文書・個別契約書の登録で判定） |
| resource_text_evidence | TEXT |  |  |  |  | 要員側 テキストエビデンス |
| renewal_status | TEXT |  | ○ | '未確認' |  | 更新対応（未確認/調整中/継続/終了） |
| contract_docs_due | TEXT |  |  |  |  | 契約書類完了期限 |
| submit_rules | TEXT |  |  |  |  | 提出先・提出ルール |
| report_send_required | INTEGER |  | ○ | 0 |  | 未使用（作業報告書の送付は常に必要として扱う） |
| report_send_condition | TEXT |  |  |  |  | 未使用 |
| other_conditions | TEXT |  |  |  |  | 条件・その他条件 |
| source_ref | TEXT |  |  |  |  | 元表No./元表行（移行時の照合用） |
| notes | TEXT |  |  |  |  | 備考 |
| created_at | TEXT |  | ○ | datetime('now') |  | 作成日時 |
| updated_at | TEXT |  | ○ | datetime('now') |  | 更新日時 |
| sales_incentive_rate_override | REAL |  |  |  |  | 案件側インセン率の上書き（空=個人→既定） |
| resource_incentive_rate_override | REAL |  |  |  |  | 要員側インセン率の上書き |
| support_fee_pay_offset | INTEGER |  | ○ | 1 |  | 支援費 支払サイト（何ヶ月後） |
| support_fee_pay_dom | INTEGER |  | ○ | 31 |  | 支援費 支払日（31=末日） |
| created_by | INTEGER |  |  |  | → users.id | 登録者（メンバーの削除可否に使う） |
| due_report_received_offset | INTEGER |  |  |  |  | 作業報告書の受領期限（対象月の何ヶ月後・空なら設定の既定） |
| due_report_received_day | INTEGER |  |  |  |  | 作業報告書の受領期限の日（31=末日・空なら設定の既定） |
| due_report_received_time | TEXT |  |  |  |  | 作業報告書の受領期限の時刻 HH:MM（空なら時刻の指定なし） |
| due_report_sent_offset | INTEGER |  |  |  |  | 作業報告書の送付期限（対象月の何ヶ月後・空なら設定の既定） |
| due_report_sent_day | INTEGER |  |  |  |  | 作業報告書の送付期限の日（31=末日・空なら設定の既定） |
| due_report_sent_time | TEXT |  |  |  |  | 作業報告書の送付期限の時刻 HH:MM（空なら時刻の指定なし） |
| due_bp_invoice_offset | INTEGER |  |  |  |  | BP請求書の受領期限（対象月の何ヶ月後・空なら設定の既定） |
| due_bp_invoice_day | INTEGER |  |  |  |  | BP請求書の受領期限の日（31=末日・空なら設定の既定） |
| due_bp_invoice_time | TEXT |  |  |  |  | BP請求書の受領期限の時刻 HH:MM（空なら時刻の指定なし） |
| due_client_invoice_offset | INTEGER |  |  |  |  | 顧客請求書の送付期限（対象月の何ヶ月後・空なら設定の既定） |
| due_client_invoice_day | INTEGER |  |  |  |  | 顧客請求書の送付期限の日（31=末日・空なら設定の既定） |
| due_client_invoice_time | TEXT |  |  |  |  | 顧客請求書の送付期限の時刻 HH:MM（空なら時刻の指定なし） |

### <a id="monthly"></a>monthly（月次）

1案件×1か月の実績（稼働時間・精算後金額）と経理書類の進み具合。(deal_id, month) で一意。

| 列 | 型 | PK | NOT NULL | 既定値 | 参照先 | 説明 |
|---|---|:-:|:-:|---|---|---|
| id | INTEGER | ○ | ○ |  |  | 月次ID |
| deal_id | INTEGER |  | ○ |  | → deals.id | 案件 |
| month | TEXT |  | ○ |  |  | 対象月 YYYY-MM |
| work_hours | REAL |  |  |  |  | 稼働時間 |
| sales_amount | INTEGER |  |  |  |  | 精算後売上（NULL=自動計算） |
| cost_amount | INTEGER |  |  |  |  | 精算後原価（NULL=自動計算） |
| extra_cost | INTEGER |  | ○ | 0 |  | 追加原価 |
| support_fee | INTEGER |  |  |  |  | NULL=案件の支援費 |
| incentive_pay_month | TEXT |  |  |  |  | 報酬支払月（予定・調整） |
| report_received_at | TEXT |  |  |  |  | 作業報告書 受領日 |
| report_received_due | TEXT |  |  |  |  | 作業報告書 受領期限 |
| report_sent_at | TEXT |  |  |  |  | 作業報告書 送付日 |
| report_sent_due | TEXT |  |  |  |  | 作業報告書 送付期限 |
| bp_invoice_received_at | TEXT |  |  |  |  | BP請求書 受領日 |
| bp_invoice_due | TEXT |  |  |  |  | BP請求書 受領期限 |
| client_invoice_sent_at | TEXT |  |  |  |  | 顧客請求書 送付日 |
| client_invoice_due | TEXT |  |  |  |  | 顧客請求書 送付期限 |
| invoice_id | INTEGER |  |  |  | → invoices.id | 載せた請求書 |
| confirmed | INTEGER |  | ○ | 0 |  | 入力確認 |
| notes | TEXT |  |  |  |  | 備考 |
| updated_at | TEXT |  | ○ | datetime('now') |  | 更新日時 |
| report_received_due_time | TEXT |  |  |  |  | 作業報告書の受領期限の時刻 HH:MM（案件の時刻から作成・個別に変更可） |
| report_sent_due_time | TEXT |  |  |  |  | 作業報告書の送付期限の時刻 HH:MM（案件の時刻から作成・個別に変更可） |
| bp_invoice_due_time | TEXT |  |  |  |  | BP請求書の受領期限の時刻 HH:MM（案件の時刻から作成・個別に変更可） |
| client_invoice_due_time | TEXT |  |  |  |  | 顧客請求書の送付期限の時刻 HH:MM（案件の時刻から作成・個別に変更可） |

### <a id="followups"></a>followups（フォロー）

1案件×1か月×（案件側／要員側）の連絡と記録。(deal_id, month, side) で一意。

| 列 | 型 | PK | NOT NULL | 既定値 | 参照先 | 説明 |
|---|---|:-:|:-:|---|---|---|
| id | INTEGER | ○ | ○ |  |  | フォローID |
| deal_id | INTEGER |  | ○ |  | → deals.id | 案件 |
| month | TEXT |  | ○ |  |  | 対象月 |
| side | TEXT |  | ○ |  |  | client=案件側 / resource=要員側 |
| owner_id | INTEGER |  |  |  | → users.id | 担当（自社） |
| contact_person | TEXT |  |  |  |  | 連絡先（先方） |
| contact_due | TEXT |  |  |  |  | 連絡期限 |
| contacted_at | TEXT |  |  |  |  | 連絡日 |
| record_due | TEXT |  |  |  |  | 記録期限 |
| recorded_at | TEXT |  |  |  |  | 記録日 |
| duties | TEXT |  |  |  |  | 担当業務 |
| headcount_plan | TEXT |  |  |  |  | 増員予定 |
| commercial_flow | TEXT |  |  |  |  | 商流 |
| phase | TEXT |  |  |  |  | フェーズ |
| market_price | TEXT |  |  |  |  | 市場感・単価 |
| budget_kpi | TEXT |  |  |  |  | 予算・KGI/KPI |
| impression | TEXT |  |  |  |  | 所感 |
| notes | TEXT |  |  |  |  | 備考 |
| updated_at | TEXT |  | ○ | datetime('now') |  | 更新日時 |

### <a id="documents"></a>documents（契約書類）

契約書類のメタ情報。ファイル本体は R2 に置き、r2_key で参照する。

| 列 | 型 | PK | NOT NULL | 既定値 | 参照先 | 説明 |
|---|---|:-:|:-:|---|---|---|
| id | INTEGER | ○ | ○ |  |  | 書類ID |
| doc_type | TEXT |  | ○ |  |  | 基本契約書/秘密保持契約書/個別契約書/注文書/注文請書/作業報告書/その他 |
| side | TEXT |  |  |  |  | client / resource |
| company_id | INTEGER |  |  |  | → companies.id | 取引先 |
| deal_id | INTEGER |  |  |  | → deals.id | 案件（削除時は NULL） |
| status | TEXT |  | ○ | '締結済' |  | 未着手/送付済/締結済/失効 |
| signed_date | TEXT |  |  |  |  | 締結日 |
| valid_from | TEXT |  |  |  |  | 有効期間 開始 |
| valid_to | TEXT |  |  |  |  | 有効期間 終了 |
| r2_key | TEXT |  |  |  |  | R2 のキー |
| filename | TEXT |  |  |  |  | ファイル名 |
| content_type | TEXT |  |  |  |  | MIME タイプ |
| size | INTEGER |  |  |  |  | サイズ（バイト） |
| notes | TEXT |  |  |  |  | 備考 |
| uploaded_by | INTEGER |  |  |  | → users.id | 登録者 |
| created_at | TEXT |  | ○ | datetime('now') |  | 作成日時 |
| sent_at | TEXT |  |  |  |  | メール送付日時 |
| sent_to | TEXT |  |  |  |  | 送付先（手動送付なら「（手動送付）」） |

### <a id="invoices"></a>invoices（請求書）

顧客への請求書。取引先×対象月で作る。状態は draft → issued → sent → paid（または void）。

| 列 | 型 | PK | NOT NULL | 既定値 | 参照先 | 説明 |
|---|---|:-:|:-:|---|---|---|
| id | INTEGER | ○ | ○ |  |  | 請求書ID |
| number | TEXT |  | ○ |  |  | 請求書番号 INV-YYYYMM-001 |
| company_id | INTEGER |  | ○ |  | → companies.id | 請求先 |
| month | TEXT |  | ○ |  |  | 対象月 |
| issue_date | TEXT |  | ○ |  |  | 発行日 |
| due_date | TEXT |  | ○ |  |  | 支払期限 |
| subject | TEXT |  |  |  |  | 件名 |
| subtotal | INTEGER |  | ○ | 0 |  | 小計 |
| tax | INTEGER |  | ○ | 0 |  | 消費税 |
| total | INTEGER |  | ○ | 0 |  | 合計 |
| status | TEXT |  | ○ | 'draft' |  | draft/issued/sent/paid/void |
| issued_at | TEXT |  |  |  |  | 発行日時 |
| issued_by | INTEGER |  |  |  | → users.id | 発行した人 |
| sent_at | TEXT |  |  |  |  | 送付日時 |
| sent_to | TEXT |  |  |  |  | 送付先 |
| paid_at | TEXT |  |  |  |  | 入金日 |
| notes | TEXT |  |  |  |  | 備考 |
| created_by | INTEGER |  |  |  | → users.id | 作成した人 |
| created_at | TEXT |  | ○ | datetime('now') |  | 作成日時 |

### <a id="invoice_items"></a>invoice_items（請求明細）

請求書の明細。月次行1件から1行を作る。

| 列 | 型 | PK | NOT NULL | 既定値 | 参照先 | 説明 |
|---|---|:-:|:-:|---|---|---|
| id | INTEGER | ○ | ○ |  |  | 明細ID |
| invoice_id | INTEGER |  | ○ |  | → invoices.id | 請求書 |
| deal_id | INTEGER |  |  |  | → deals.id | 案件 |
| monthly_id | INTEGER |  |  |  | → monthly.id | 月次 |
| description | TEXT |  | ○ |  |  | 品目 |
| quantity | REAL |  | ○ | 1 |  | 数量 |
| unit | TEXT |  | ○ | '式' |  | 単位 |
| unit_price | INTEGER |  | ○ | 0 |  | 単価 |
| amount | INTEGER |  | ○ | 0 |  | 金額 |
| sort | INTEGER |  | ○ | 0 |  | 並び順 |

### <a id="deleted_deals"></a>deleted_deals（削除した案件）

削除した案件のスナップショット（案件・月次・フォロー・書類ID の JSON）。30日間保持し、期限を過ぎたら毎朝の処理で消す。

| 列 | 型 | PK | NOT NULL | 既定値 | 参照先 | 説明 |
|---|---|:-:|:-:|---|---|---|
| id | INTEGER | ○ | ○ |  |  | ゴミ箱ID |
| deal_id | INTEGER |  | ○ |  |  | 元の案件ID（復元時に同じIDで戻す） |
| project_name | TEXT |  |  |  |  | 案件名（一覧表示用） |
| client_name | TEXT |  |  |  |  | 案件会社名 |
| engineer_name | TEXT |  |  |  |  | 要員名 |
| sales_owner_id | INTEGER |  |  |  |  | 案件担当（表示範囲の判定用） |
| resource_owner_id | INTEGER |  |  |  |  | 要員担当（同上） |
| created_by | INTEGER |  |  |  |  | 登録者（同上） |
| snapshot | TEXT |  | ○ |  |  | 案件・月次・フォロー・紐づく書類IDの JSON |
| deleted_by | INTEGER |  |  |  | → users.id | 削除した人 |
| deleted_at | TEXT |  | ○ | datetime('now') |  | 削除日時 |
| expires_at | TEXT |  | ○ |  |  | 復元期限（削除の30日後） |

### <a id="hearings"></a>hearings（ヒアリング（未使用））

当初のヒアリング管理用。画面からは外しており、現在は使っていない。

| 列 | 型 | PK | NOT NULL | 既定値 | 参照先 | 説明 |
|---|---|:-:|:-:|---|---|---|
| id | INTEGER | ○ | ○ |  |  | ID |
| kind | TEXT |  | ○ | 'project' |  | project / engineer |
| status | TEXT |  | ○ | 'ヒアリング中' |  | 状態 |
| title | TEXT |  | ○ |  |  | 件名 |
| company_id | INTEGER |  |  |  | → companies.id | 取引先 |
| company_name | TEXT |  |  |  |  |  |
| contact | TEXT |  |  |  |  |  |
| owner_id | INTEGER |  |  |  | → users.id | 担当 |
| background | TEXT |  |  |  |  | 背景・目的 |
| description | TEXT |  |  |  |  | 業務内容 |
| skills_required | TEXT |  |  |  |  |  |
| skills_nice | TEXT |  |  |  |  |  |
| headcount | INTEGER |  |  |  |  |  |
| start_date | TEXT |  |  |  |  |  |
| period | TEXT |  |  |  |  |  |
| location | TEXT |  |  |  |  |  |
| remote | TEXT |  |  |  |  |  |
| price_min | INTEGER |  |  |  |  |  |
| price_max | INTEGER |  |  |  |  |  |
| settlement | TEXT |  |  |  |  | 精算幅 |
| payment_site | TEXT |  |  |  |  |  |
| commercial_flow | TEXT |  |  |  |  |  |
| interviews | TEXT |  |  |  |  | 面談回数 |
| restrictions | TEXT |  |  |  |  | 外国籍・年齢・個人事業主可否など |
| decision_maker | TEXT |  |  |  |  |  |
| competitors | TEXT |  |  |  |  |  |
| budget_kpi | TEXT |  |  |  |  |  |
| next_action | TEXT |  |  |  |  |  |
| next_action_date | TEXT |  |  |  |  |  |
| notes | TEXT |  |  |  |  |  |
| deal_id | INTEGER |  |  |  | → deals.id | 案件化した案件 |
| created_at | TEXT |  | ○ | datetime('now') |  |  |
| updated_at | TEXT |  | ○ | datetime('now') |  |  |

### <a id="settings"></a>settings（設定）

キーと値の組。自社情報・請求書・期限・アラート・メール・インセンティブの既定値。

| 列 | 型 | PK | NOT NULL | 既定値 | 参照先 | 説明 |
|---|---|:-:|:-:|---|---|---|
| key | TEXT | ○ | ○ |  |  | 設定キー |
| value | TEXT |  |  |  |  | 値 |

### <a id="audit_logs"></a>audit_logs（操作ログ）

誰が・いつ・何をしたか。消さない。

| 列 | 型 | PK | NOT NULL | 既定値 | 参照先 | 説明 |
|---|---|:-:|:-:|---|---|---|
| id | INTEGER | ○ | ○ |  |  | ログID |
| user_id | INTEGER |  |  |  |  | 操作した人（自動処理は NULL） |
| action | TEXT |  | ○ |  |  | 操作 例 deal.delete |
| entity | TEXT |  |  |  |  | 対象テーブル |
| entity_id | INTEGER |  |  |  |  | 対象ID |
| detail | TEXT |  |  |  |  | 内容（JSON） |
| ip | TEXT |  |  |  |  | IP |
| created_at | TEXT |  | ○ | datetime('now') |  | 日時（UTC） |

## 4. 設定（settings）のキー

| キー | 初期値 | 内容 |
|---|---|---|
| company_name／company_address／company_tel | 空 | 自社の社名・住所・電話（請求書に印字） |
| registration_no | 空 | 適格請求書発行事業者の登録番号 |
| bank_info | 空 | 振込先 |
| billing_user_id | 空 | 顧客への請求書送付の担当（自社） |
| invoice_prefix | INV | 請求書番号の接頭辞 |
| tax_rate | 0.1 | 消費税率 |
| due_report_received | 3 | 作業報告書の受領期限（翌月◯日）。案件ごとに上書き可（deals.due_*） |
| due_report_sent | 5 | 作業報告書の送付期限（翌月◯日） |
| due_bp_invoice | 5 | BP請求書の受領期限（翌月◯日） |
| due_client_invoice | 7 | 顧客請求書の送付期限（翌月◯日） |
| due_contact | 20 | フォロー連絡の期限（当月◯日） |
| due_record | 25 | フォロー記録の期限（当月◯日） |
| renewal_alert_days | 45 | 契約終了の何日前から更新アラートを出すか |
| soon_days | 3 | 期限の何日前から「まもなく」と出すか |
| alert_email | 空 | アラートのまとめの送信先 |
| mail_from／mail_reply_notice | 空 | 共通の送信元／返信先（各用途が空欄のときに使う。送信元も空なら環境変数 MAIL_FROM） |
| mail_from_invite／mail_reply_invite | 空 | 招待メールの送信元／返信先 |
| mail_from_reset／mail_reply_reset | 空 | パスワード再設定メールの送信元／返信先 |
| mail_from_alert／mail_reply_alert | 空 | 期限アラートの送信元／返信先 |
| mail_from_invoice／mail_reply_invoice | 空 | 請求書の送信元／返信先 |
| mail_from_contract／mail_reply_contract | 空 | 契約書類の送信元／返信先 |
| default_sales_incentive_rate | 0 | インセン率の既定値（案件側） |
| default_resource_incentive_rate | 0 | インセン率の既定値（要員側） |

## 5. インデックス・制約

| テーブル | 名前・内容 |
|---|---|
| users | email は一意 |
| sessions | idx_sessions_user（user_id） |
| deals | idx_deals_owner（sales_owner_id, resource_owner_id）、status は planned/active/ended のいずれか |
| monthly | (deal_id, month) は一意、idx_monthly_month（month） |
| followups | (deal_id, month, side) は一意、side は client/resource のいずれか |
| documents | idx_documents_company（company_id）、idx_documents_deal（deal_id） |
| invoices | number は一意、status は draft/issued/sent/paid/void のいずれか |
| deleted_deals | idx_deleted_deals_expires（expires_at） |

| 削除時の動き | 内容 |
|---|---|
| deals を削除 | monthly・followups は一緒に削除（ON DELETE CASCADE）、documents.deal_id は NULL（ON DELETE SET NULL）。削除前に deleted_deals へ保存する |
| invoices を削除（下書きのみ） | invoice_items は一緒に削除 |
| users | 削除せず active=0 で無効化する |

## 6. 変更履歴（マイグレーション）

| ファイル | 内容 |
|---|---|
| 0001_init.sql | 初期作成 |
| 0002_incentive_rates_support_fee_site.sql | 個人のインセン率（users）、案件ごとのインセン率の上書き・支援費の支払いサイト（deals）、インセン既定値・送信元の設定 |
| 0003_deal_trash_created_by.sql | 案件の登録者（deals.created_by）、削除した案件（deleted_deals） |
| 0004_mail_senders_document_send.sql | 用途ごとの送信元・返信先の設定、書類のメール送付の記録（documents.sent_at・sent_to） |
| 0005_mail_senders_notice_split.sql | 招待・パスワード再設定・期限アラートの送信元・返信先の設定 |
| 0006_deal_due_overrides.sql | 案件ごとの作業報告書・請求書の期限（deals.due_*_offset／due_*_day／due_*_time）、月次の期限の時刻（monthly.*_due_time） |
| 0007_company_nda_required.sql | 取引先ごとに秘密保持契約書が必要か（companies.nda_required） |
| 0008_settle_unit_fixed.sql | 精算単位・精算：固定（deals.c_/r_settle_unit・c_/r_settle_fixed） |
