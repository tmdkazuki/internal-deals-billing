# SES管理（internal-deals-billing）

SES の案件・月次（経理）・フォロー・契約書類・請求書・インセンティブを管理する Web アプリ。
Cloudflare Workers（Hono API ＋ React SPA を Workers Assets で配信）・D1・R2・Cron で動く。

## よく使うコマンド

| やること | コマンド |
|---|---|
| 初回セットアップ（依存・ローカル DB・ビルド） | `npm run setup` |
| デモデータ投入（ローカルのみ） | `npm run seed`（作り直し: `npm run seed -- --reset`） |
| 起動（http://localhost:8787） | `npm run dev`（動き続けるのでバックグラウンドで） |
| デモユーザーの2段階認証コード | `npm run totp` |
| 型チェック / テスト | `npm run typecheck` / `npm test` |
| 本番の初期構築（ユーザーの PC で） | `npm run cf:setup` |

デモユーザー（`npm run seed` 後）: `exec@example.com`（経営）/ `manager@example.com`（マネージャー）/ `member@example.com`（メンバー）、パスワード `DemoPassw0rd!`。

画面の確認は Playwright で http://localhost:8787 を開き、ログイン → `npm run totp` のコードで2段階認証 → 各画面。
クラウドの Claude Code セッションからは Cloudflare の API に接続できないため、`--remote`・`deploy`・`cf:setup` は実行できない（ローカルの `wrangler dev` は動く）。

## 構成

- `migrations/` … D1 スキーマ。**変更は新しい番号のファイルを追加する**（本番適用後の `0001_init.sql` は書き換えない）
- `src/shared/calc.ts` … 精算・粗利（案件側／要員側で半分ずつ）・インセン・日付。画面と API で共通。変更したら `test/calc.test.ts` も更新
- `src/shared/invoiceHtml.ts` … 請求書 HTML（印刷とメールで共通）
- `src/worker/` … `index.ts`（ルーティング・Cron）、`auth.ts`（パスワード＋TOTP・セッション・権限）、`monthly.ts`（月次行の自動作成・計算・担当範囲 `dealScope`）、`alerts.ts`（期限アラート）、`routes/core.ts`・`routes/ops.ts`（API）
- `src/client/` … React。`fields.ts` に入力項目の定義、`ui.tsx` に汎用フォーム・ルーター・部品、`pages/` に画面
- `scripts/` … `seed-local.mjs`（デモデータ）、`totp.mjs`（認証コード）、`cf-setup.mjs`（Cloudflare 初期構築）

## ルール

- 権限: member（案件・月次は全件閲覧可・編集／複製／削除／月次入力は自分が登録した案件か担当の案件のみ＝`dealScope`・`canEditRow`・インセン非表示）< manager（全案件・請求書・インセン閲覧）< executive（インセン設定・ユーザー・設定）。案件の削除もメンバーは自分が登録した案件（`deals.created_by`）か担当の案件のみ、マネージャー以上は全案件。削除は `deleted_deals` に30日保存して復元可（Cron で期限切れを消去、`audit_logs` は消さない）。インセン関連は `routes/incentives.ts` 以外の API で返さない（`stripIncentive`）。API 側で必ず `requireRole` / `dealScope` / `assertDealAccess`（編集）・`assertDealView`（閲覧）を通す
- SQL は必ずプレースホルダ（`?`）。列名は `pick()` の許可リストで絞る
- 画面の文言は日本語。金額は整数（円）、率は小数（0.1 = 10%）、日付は `YYYY-MM-DD`、月は `YYYY-MM`（JST 基準）
- `main` への push で GitHub Actions がテスト → D1 マイグレーション → デプロイする。作業はブランチで行い、本番 DB（`--remote`）には直接触らない
