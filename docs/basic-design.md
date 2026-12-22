# 基本設計書 — SES管理（internal-deals-billing）

| 項目 | 内容 |
|---|---|
| 版 | 1.1 |
| 作成日 | 2026-12-20 |
| 関連資料 | [要件定義書](requirements.md)／[DB図](db-diagram.md)／[ER図](er-diagram.md) |

---

## 1. システム構成

```mermaid
flowchart LR
  U["利用者のブラウザ<br/>（PC・スマホ）"] -- HTTPS --> W
  subgraph CF["Cloudflare"]
    W["Workers：ses-manager<br/>Hono API ＋ 画面（React）の配信"]
    D1[("D1：ses_db<br/>SQLite")]
    R2[("R2：ses-files<br/>契約書類ファイル")]
    CRON["Cron：毎日 0:00 UTC<br/>（日本時間 9:00）"]
    W --> D1
    W --> R2
    CRON --> W
  end
  W -- "メール送信 API" --> RS["Resend"]
  W -- "Webhook（任意）" --> SL["Slack"]
  GH["GitHub<br/>tmdkazuki/internal-deals-billing"] -- "main に push" --> GA["GitHub Actions<br/>型チェック・テスト・DB更新・公開"]
  GA -- "wrangler" --> CF
```

| 要素 | 役割 |
|---|---|
| Cloudflare Workers | API（`/api/*`）と画面（静的ファイル）を1つの Worker で配信する |
| D1 | 全データ（[DB図](db-diagram.md)）。データの変更は `migrations/` の番号付きファイルで行う |
| R2 | 契約書類のファイル本体。D1 の `documents.r2_key` で参照する |
| Cron Trigger | 毎朝の処理（月次行の作成、期限切れの削除案件の消去、アラートメール） |
| Resend | メール送信（送信専用サブドメイン） |
| GitHub Actions | `main` への push で、型チェック → テスト → ビルド → D1 マイグレーション → デプロイ |

## 2. 技術スタック

| 区分 | 採用技術 |
|---|---|
| サーバー | Cloudflare Workers、Hono、TypeScript |
| 画面 | React 19（SPA）、Vite、自前の軽量ルーター・フォーム部品 |
| DB | Cloudflare D1（SQLite） |
| ファイル | Cloudflare R2 |
| テスト | Vitest（計算ロジックの単体テスト）、Playwright（画面の動作確認） |
| 開発 | Wrangler（ローカルで D1・R2 を再現して起動）、デモデータ投入スクリプト |

### 2.1 ソース構成

```
migrations/          D1 のスキーマ（0001_init → 0002 → 0003 …）
src/shared/          画面と API で共通：calc.ts（精算・粗利・インセン・日付）、invoiceHtml.ts（請求書の HTML）
src/worker/          API
  index.ts           ルーティング、セキュリティヘッダー、Origin 確認、Cron
  auth.ts            ログイン・2段階認証・セッション・招待・パスワード再設定・権限チェック
  monthly.ts         月次行の自動作成、月次の計算、担当範囲（dealScope）
  alerts.ts          アラートの収集、毎朝の処理
  mail.ts            Resend・Slack への送信
  routes/core.ts     ユーザー・取引先・要員・案件・設定・操作ログ
  routes/ops.ts      月次・フォロー・書類・請求書・アラート・ダッシュボード
  routes/incentives.ts インセンティブ
src/client/          画面（pages/ に画面ごとのファイル、fields.ts に入力項目の定義）
scripts/             デモデータ・認証コード表示・Cloudflare 初期構築
test/                単体テスト
```

## 3. 画面設計

### 3.1 画面一覧

| No | 画面 | URL | 表示できる権限 | 主な機能 |
|---|---|---|---|---|
| S-01 | ログイン | （未ログイン時） | 全員 | メール・パスワード、パスワードを忘れた |
| S-02 | 2段階認証 | （ログイン後） | 全員 | 初回は QR 登録、以後は6桁コード |
| S-03 | 初期設定 | （ユーザー0人のとき） | — | 最初の経営メンバーを登録 |
| S-04 | 招待の受諾／パスワード再設定 | `?invite=` / `?reset=` | — | パスワードの設定 |
| S-10 | ダッシュボード | `/` | 全員 | 当月の売上・原価・粗利、担当者別粗利、アラート |
| S-20 | 案件一覧 | `/deals` | 全員 | 検索・絞り込み、行ごとの複製・削除、新規、削除した案件へ |
| S-21 | 案件の登録・編集 | `/deals/new`、`/deals/:id/edit` | 全員（編集は担当者とマネージャー以上） | 入力、粗利のプレビュー、要員会社・要員のその場登録 |
| S-22 | 案件の詳細 | `/deals/:id` | 全員 | 担当・金額・契約・期限・月次・フォロー・書類、案件一覧に戻る・編集・複製・削除 |
| S-23 | 削除した案件 | `/deals/trash` | 全員（メンバーは自分に関係する分） | 30日以内の復元 |
| S-30 | 月次・経理 | `/monthly` | 全員（メンバーは担当分） | 稼働時間・金額・経理書類の入力、月次行の作成、CSV 出力 |
| S-40 | フォロー | `/followups` | 全員（メンバーは担当分） | 連絡・記録、前月の写し |
| S-50 | 契約書類 | `/documents` | 全員 | アップロード・ダウンロード・削除（削除はマネージャー以上） |
| S-60 | 請求書一覧 | `/invoices` | マネージャー以上 | 請求候補（取引先×月）、作成 |
| S-61 | 請求書の詳細 | `/invoices/:id` | マネージャー以上 | 明細の編集、発行、メール送付、入金、取消、印刷 |
| S-70 | インセンティブ | `/incentives` | マネージャー以上（設定は経営メンバー） | 集計／個人ごとの率（一斉設定）／案件ごとの設定 |
| S-80 | 取引先 | `/companies` | 全員 | 登録・編集・削除 |
| S-81 | 要員 | `/engineers` | 全員 | 登録・編集・削除 |
| S-90 | ユーザー・権限 | `/users` | 経営メンバー | 招待、権限変更、無効化、2段階認証リセット |
| S-91 | 設定 | `/settings` | 全員（変更は経営メンバー） | 自社情報、請求書、期限、メール、アラートの手動実行 |
| S-92 | 操作ログ | `/audit` | 経営メンバー | 直近300件 |
| S-93 | 自分のアカウント | `/account` | 全員 | パスワード変更、できること／まだできないこと |

### 3.2 画面遷移

```mermaid
flowchart TD
  L[S-01 ログイン] --> M[S-02 2段階認証]
  M --> D[S-10 ダッシュボード]
  D --> DL[S-20 案件一覧]
  DL --> DD[S-22 案件の詳細]
  DL --> DE[S-21 案件の登録]
  DL --> TR[S-23 削除した案件]
  DD --> DE2[S-21 案件の編集]
  DD -- 複製（確認のあと） --> DE3[S-21 案件の登録<br/>中身を写した状態]
  DL -- 複製（確認のあと） --> DE3
  DD -- 削除 --> TR
  TR -- 復元 --> DD
  D --> MO[S-30 月次・経理]
  D --> FO[S-40 フォロー]
  D --> DO[S-50 契約書類]
  D --> IV[S-60 請求書一覧] --> IVD[S-61 請求書の詳細]
  D --> IN[S-70 インセンティブ]
  D --> CO[S-80 取引先]
  D --> EN[S-81 要員]
  D --> US[S-90 ユーザー・権限]
  D --> SE[S-91 設定]
  US --> AU[S-92 操作ログ]
  D --> AC[S-93 自分のアカウント]
```

左のメニューは、権限に応じて表示する項目を変える（請求書・インセンティブはマネージャー以上、ユーザー・権限は経営メンバー）。

## 4. API 設計

- すべて JSON。`/api/auth/*` 以外はログインと2段階認証が済んでいることが必要。
- 更新系（GET 以外）は、`Origin` ヘッダーがアプリ自身でなければ 403。
- エラーは `{"error": "日本語のメッセージ"}` と HTTP ステータス（400 入力不備、401 未ログイン、403 権限なし、404 なし、429 ロック中）。

### 4.1 API 一覧

| 区分 | メソッド・パス | 権限 | 内容 |
|---|---|---|---|
| 認証 | GET `/api/auth/state` | — | ログイン状態・初期設定の要否 |
| | POST `/api/auth/setup` | — | 最初の経営メンバーの登録（ユーザー0人のときだけ） |
| | POST `/api/auth/login`／`logout` | — | ログイン／ログアウト |
| | POST `/api/auth/totp/setup`／`enable`／`verify` | ログイン済み | 2段階認証の登録・確認 |
| | GET `/api/auth/invite/:token`、POST `/api/auth/invite/accept` | — | 招待の確認・受諾 |
| | POST `/api/auth/forgot`／`reset` | — | パスワード再設定 |
| | POST `/api/auth/password` | 全員 | パスワード変更 |
| ユーザー | GET `/api/users/options` | 全員 | 選択肢用の氏名一覧 |
| | GET `/api/users`、POST `/api/users/invite`、PATCH `/api/users/:id`、POST `/api/users/:id/reset-2fa` | 経営 | ユーザー管理 |
| 取引先 | GET／POST `/api/companies`、GET／PUT `/api/companies/:id` | 全員 | 一覧・登録・編集 |
| | DELETE `/api/companies/:id` | マネージャー | 削除（使用中は不可） |
| 要員 | GET／POST `/api/engineers`、PUT `/api/engineers/:id` | 全員 | 一覧・登録・編集 |
| | DELETE `/api/engineers/:id` | マネージャー | 削除（使用中は不可） |
| 案件 | GET `/api/deals` | 全員 | 一覧（全件。検索・状態・担当で絞り込み） |
| | GET `/api/deals/:id` | 全員 | 詳細（月次・フォロー・書類を含む） |
| | POST `/api/deals` | 全員 | 登録（メンバーは自分が担当になること）。`copy_from` を付けると複製として保存（元の案件の編集権限が必要・インセン設定を写す） |
| | PUT `/api/deals/:id` | 担当者・マネージャー | 更新 |
| | DELETE `/api/deals/:id` | 登録者（メンバー）・マネージャー | 削除（ゴミ箱へ） |
| | GET `/api/deals/trash` | 全員（メンバーは関係する分） | 削除した案件 |
| | POST `/api/deals/trash/:tid/restore` | 同上 | 復元 |
| 月次 | POST `/api/monthly/ensure` | 全員 | 指定月の月次行・フォロー行を作る |
| | GET `/api/monthly?month=` | 全員（メンバーは担当分） | 月次一覧と整合チェック |
| | PATCH `/api/monthly/:id` | 担当者・マネージャー | 稼働時間・書類日付など（金額の上書きはマネージャー） |
| | GET `/api/monthly/export?month=` | 全員（メンバーは担当分） | CSV |
| フォロー | GET `/api/followups?month=`、PATCH `/api/followups/:id`、POST `/api/followups/:id/copy-prev` | 担当者・マネージャー | 一覧・記録・前月の写し |
| 書類 | GET／POST `/api/documents`（POST は取引先が必須。案件を付けて側が空なら、取引先が案件会社なら案件側・それ以外は要員側）、GET `/api/documents/:id/file` | 全員（アップロードは担当者） | 一覧・アップロード・ダウンロード |
| | GET `/api/documents/:id/mail-draft`、POST `/api/documents/:id/send` | 担当者・マネージャー（取引先だけの書類はマネージャー） | 送付メールの下書き・添付して送付 |
| | PATCH `/api/documents/:id` | 案件の書類は担当者・マネージャー、取引先の書類は全員 | 状態・側・日付・メモの変更 |
| | DELETE `/api/documents/:id` | マネージャー | 削除 |
| 請求書 | GET `/api/invoices`、GET `/api/invoices/candidates` | マネージャー | 一覧・請求候補 |
| | POST `/api/invoices`、GET／PUT `/api/invoices/:id` | マネージャー | 作成・表示・明細編集 |
| | POST `/api/invoices/:id/issue`／`send`／`paid`／`void`、DELETE `/api/invoices/:id` | マネージャー | 発行・送付・入金・取消・下書き削除 |
| インセン | GET `/api/incentives/config`、GET `/api/incentives/report` | マネージャー | 設定内容・集計 |
| | PUT `/api/incentives/defaults`／`users`／`deals/:id`、PATCH `/api/incentives/monthly/:id` | 経営 | 既定値・個人の率（一斉）・案件ごと・支払月 |
| その他 | GET `/api/dashboard`、GET `/api/alerts` | 全員（メンバーは担当分） | ダッシュボード・アラート |
| | POST `/api/alerts/run` | 経営 | 毎朝の処理を今すぐ実行 |
| | GET `/api/settings` | 全員 | 設定 |
| | PUT `/api/settings`、POST `/api/settings/test-mail` | 経営 | 設定の保存・テストメール |
| | GET `/api/audit` | 経営 | 操作ログ |

## 5. 認証・セッション

```mermaid
sequenceDiagram
  actor U as 利用者
  participant W as Worker
  participant DB as D1
  U->>W: POST /api/auth/login（メール・パスワード）
  W->>DB: users を検索、ロック確認
  W->>W: PBKDF2 でパスワードを照合
  W->>DB: sessions に登録（mfa_passed = 0、トークンは SHA-256 で保存）
  W-->>U: Cookie（HttpOnly・Secure・SameSite=Strict、12時間）
  U->>W: POST /api/auth/totp/verify（6桁コード）
  W->>W: TOTP（30秒・前後1ステップ）を照合、使用済みステップは拒否
  W->>DB: sessions.mfa_passed = 1、操作ログ「login」
  W-->>U: OK → 画面を表示
```

| 項目 | 方式 |
|---|---|
| パスワード | PBKDF2-SHA256、10万回、ユーザーごとのソルト。12文字以上・英字と数字 |
| 2段階認証 | TOTP（RFC 6238、6桁・30秒）。全員必須。`totp_last_step` で同じコードの再利用を防ぐ |
| ロック | 連続5回失敗で15分ロック（パスワード・コードとも） |
| セッション | ランダムなトークンを Cookie に入れ、DB には SHA-256 を保存。12時間で失効。パスワード変更で他のセッションを削除 |
| 招待・再設定 | ランダムなトークン（DB にはハッシュ）。招待は7日、再設定は1時間、どちらも1回限り |
| CSRF | SameSite=Strict の Cookie と、更新系リクエストの Origin 確認 |
| ヘッダー | CSP、X-Frame-Options、Referrer-Policy などを付ける |

## 6. 権限制御

| 仕組み | 使う場所 |
|---|---|
| `requireRole("manager" / "executive")` | ルート単位の制限（請求書、インセン、ユーザー、設定の変更、削除など） |
| `assertDealView` | 案件の閲覧（全員） |
| `assertDealAccess` | 案件の編集・月次・フォロー・書類のアップロード（メンバーは担当案件のみ。担当外は 403） |
| `dealScope` | 月次・フォロー・ダッシュボード・アラートの一覧の絞り込み（メンバーは担当案件のみ） |
| `stripIncentive` | インセンティブ用以外の API の応答から、インセンティブの項目を取り除く |
| 画面側 | メニューやボタンを権限に応じて出し分け、できない操作は「（担当者のみ）」などと表示する。最終的な判定は必ずサーバー側 |

## 7. 主な処理

### 7.1 月次行の作成（`ensureMonth`）
1. 対象月に稼働している案件（状態が「予定」以外で、契約期間が対象月にかかっているもの）を探す。
2. 月次行がなければ作る。期限は案件の上書き（`deals.due_*_offset`＝何ヶ月後・`due_*_day`＝日）があればそれを、無ければ設定を使う：作業報告書の受領＝翌月 `due_report_received` 日、送付＝翌月 `due_report_sent` 日、BP請求書＝翌月 `due_bp_invoice` 日、顧客請求書＝翌月 `due_client_invoice` 日（`monthly.ts` の `dueDatesFor`）。時刻（`deals.due_*_time`、HH:MM）があれば `monthly.*_due_time` にも入れ、アラートでは当日その時刻を過ぎたら期限超過にする。案件の期限を変えると、未完了の月次行の期限を引き直す。
3. フォロー行（案件側・要員側）がなければ作る。連絡期限＝当月 `due_contact` 日、記録期限＝当月 `due_record` 日。

### 7.2 月次の計算（`computeMonthly`）
- 精算 → 売上・原価（手入力があればそれを使う）→ 粗利 → 案件側・要員側への配分。計算式は[要件定義書 6章](requirements.md#6-業務ルール計算)。
- インセンティブの率は SQL の COALESCE で「案件ごとの上書き → インセン担当者の個人の率 → 全体の既定値」の順に決める。
- 計算は `src/shared/calc.ts` にまとめ、画面（プレビュー）と API で同じものを使う。

### 7.3 毎朝の処理（Cron、日本時間 9:00）
```mermaid
flowchart LR
  A[開始] --> B[当月の月次行を作成<br/>25日以降は翌月分も]
  B --> C[削除から30日を過ぎた案件を消去<br/>操作ログに deal.purge]
  C --> D[アラートを収集]
  D --> E{要対応あり？}
  E -- なし --> Z[終了]
  E -- あり --> F[担当者ごとに<br/>自分のアラートをメール]
  F --> G[まとめをアラート用アドレスと<br/>Slack に送る（設定時）]
  G --> Z
```

### 7.4 案件の削除と復元
```mermaid
flowchart LR
  X[削除] --> Y{請求書に<br/>載っている？}
  Y -- はい --> N[削除不可]
  Y -- いいえ --> S[案件・月次・フォロー・書類IDを<br/>JSON にして deleted_deals へ]
  S --> DEL[deals を削除<br/>月次・フォローも連動して削除<br/>書類は紐づけを外して残す]
  DEL --> LOG[操作ログ deal.delete]
  DEL -. 30日以内 .-> R[復元：同じIDで戻す<br/>消えた取引先・要員への参照は空欄に]
  DEL -. 30日経過 .-> P[毎朝の処理で消去]
```

### 7.5 請求書
1. 請求候補：対象月の、請求書に未登録の月次行を取引先ごとにまとめる。
2. 作成：月次行1件＝明細1行（数量1、単価＝精算後の売上）。番号は `接頭辞-YYYYMM-連番`。支払期限は先頭の案件の支払いサイトから決める。
3. 小計・消費税（切り捨て）・合計を計算する。明細は下書きの間だけ編集できる。
4. 発行 → 送付（取引先の `billing_email` へ HTML メール）→ 入金。発行後は取消のみ。
5. 印刷とメールは同じ HTML（`src/shared/invoiceHtml.ts`）を使う。

## 8. メール

| 種類 | 宛先 | きっかけ |
|---|---|---|
| 招待 | 招待された人 | ユーザーの招待 |
| パスワード再設定 | 本人 | 「パスワードを忘れた」 |
| 期限アラート | 各担当者 | 毎朝 9:00 |
| アラートのまとめ | 設定のアラート用アドレス | 毎朝 9:00 |
| 請求書 | 取引先の請求先メールアドレス | 請求書の「送付」 |
| 契約書類（ファイル添付） | 画面で入力（初期値は相手の会社の担当者メール） | 書類の「メールで送付」 |
| テストメール | 自分 | 設定画面のボタン |

- Resend の API で送る。API キーは Cloudflare のシークレット `RESEND_API_KEY`。
- 送信元（差出人）と返信先は用途ごとに設定する。

| 用途 | 対象のメール | 送信元の設定 | 返信先の設定 |
|---|---|---|---|
| 共通（既定） | 各用途が空欄のとき | `mail_from`（空なら環境変数 `MAIL_FROM`） | `mail_reply_notice` |
| 招待 | 招待メール（宛先：招待した人） | `mail_from_invite` | `mail_reply_invite` |
| パスワード再設定 | 再設定リンク（宛先：本人） | `mail_from_reset` | `mail_reply_reset` |
| 期限アラート | 毎朝のアラート（宛先：各担当者）とまとめ（宛先：設定のアラート用アドレス） | `mail_from_alert` | `mail_reply_alert` |
| 請求書 | 請求書の送付（宛先：取引先の請求先） | `mail_from_invoice` | `mail_reply_invoice` |
| 契約書類 | 書類の送付（ファイル添付、宛先は画面で入力） | `mail_from_contract` | `mail_reply_contract` |

- 各用途の送信元・返信先が空欄なら、共通（`mail_from`・`mail_reply_notice`）を使う。

- 送信元は、Resend で認証したドメイン（例 `mail.自社ドメイン`）のアドレスにする。@ の前は自由に分けられる（例 `billing@`・`contract@`）。
- キーがないときは送らず、招待リンクなどは画面に表示する。

## 9. ファイル保存

- R2 のキーは `docs/<ランダムなID>/<元のファイル名>`。1ファイル20MBまで。
- ダウンロードは Worker を通し、ログイン済みの人だけが取得できる。直接の URL は公開しない。
- 案件を削除しても書類は残す（紐づけを外し、復元時に戻す）。

## 10. ログ

| 種類 | 保存先 | 内容 |
|---|---|---|
| 操作ログ | D1 `audit_logs` | ユーザー、操作（例 `deal.create`／`deal.delete`／`deal.restore`／`deal.purge`／`invoice.issue`／`login`）、対象、内容（JSON）、IP。削除しない |
| 実行ログ | Cloudflare Workers のログ | エラーの詳細（画面には一般的なメッセージだけを返す） |

## 11. 環境・デプロイ

| 環境 | 内容 |
|---|---|
| ローカル | `npm run dev`（Wrangler が D1・R2 を再現）。`npm run seed` でデモデータ |
| 本番 | Cloudflare（Worker `ses-manager`、D1 `ses_db`、R2 `ses-files`）。URL は `https://ses-manager.k-tomoda-45a.workers.dev` |

| 設定値 | 種類 | 内容 |
|---|---|---|
| `APP_URL` | 変数（wrangler.toml） | メール内のリンクに使う URL |
| `MAIL_FROM` | 変数 | 送信元の既定値 |
| `RESEND_API_KEY` | シークレット | メール送信の API キー |
| `SLACK_WEBHOOK_URL` | シークレット（任意） | Slack 通知 |
| `CLOUDFLARE_API_TOKEN`／`CLOUDFLARE_ACCOUNT_ID` | GitHub のシークレット | 自動デプロイ用 |

デプロイの流れ：作業ブランチ → `main` に取り込み → GitHub Actions（型チェック → テスト → ビルド → `wrangler d1 migrations apply --remote` → `wrangler deploy`）。
DB の変更は新しい番号のマイグレーションファイルを追加して行い、適用済みのファイルは書き換えない。
