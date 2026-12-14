// Cloudflare の初期構築をまとめて行う（手元の PC で 1 回だけ実行）
//   1. ログイン確認  2. D1 を作成（既存なら再利用）して wrangler.toml に ID を書く
//   3. R2 バケットを作成  4. 本番 DB にマイグレーション  5. デプロイ
// 使い方: npm run cf:setup                       … 全部
//         npm run cf:setup -- --url https://ses.example.co.jp --from "SES管理 <noreply@example.co.jp>"
//         npm run cf:setup -- --no-deploy        … デプロイ以外
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const DB = "ses_db";
const BUCKET = "ses-files";
const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : undefined; };
const run = (args, opts = {}) => execFileSync("npx", ["wrangler", ...args], { encoding: "utf8", stdio: ["inherit", "pipe", "pipe"], ...opts });
const live = (args) => { const r = spawnSync("npx", ["wrangler", ...args], { stdio: "inherit" }); if (r.status !== 0) process.exit(r.status ?? 1); };
const step = (s) => console.log(`\n▶ ${s}`);

step("Cloudflare のログインを確認");
let who = "";
try { who = run(["whoami"]); } catch (e) { who = String(e.stdout ?? ""); }
if (/not authenticated|not logged in/i.test(who) || !/@/.test(who)) { console.log("未ログインです。ブラウザでログインしてください。"); live(["login"]); }
else console.log(who.split("\n").filter((l) => /@|Account/i.test(l)).join("\n"));

step(`D1 データベース ${DB}`);
const findDb = () => (JSON.parse(run(["d1", "list", "--json"])) || []).find((d) => d.name === DB);
let db = findDb();
if (!db) { live(["d1", "create", DB]); db = findDb(); } else console.log("既存のデータベースを使います");
if (!db?.uuid) { console.error("D1 の ID を取得できませんでした。`npx wrangler d1 list` で確認してください"); process.exit(1); }
let toml = readFileSync("wrangler.toml", "utf8");
toml = toml.replace(/database_id = "[^"]*"/, `database_id = "${db.uuid}"`);
const url = arg("--url"); if (url) toml = toml.replace(/APP_URL = "[^"]*"/, `APP_URL = "${url}"`);
const from = arg("--from"); if (from) toml = toml.replace(/MAIL_FROM = "[^"]*"/, `MAIL_FROM = "${from.replace(/"/g, '\\"')}"`);
writeFileSync("wrangler.toml", toml);
console.log(`wrangler.toml に database_id = ${db.uuid} を書きました`);

step(`R2 バケット ${BUCKET}`);
const buckets = run(["r2", "bucket", "list"]);
if (buckets.includes(BUCKET)) console.log("既存のバケットを使います");
else live(["r2", "bucket", "create", BUCKET]);

step("本番データベースにマイグレーション");
live(["d1", "migrations", "apply", DB, "--remote"]);

if (!process.argv.includes("--no-deploy")) {
  step("デプロイ");
  spawnSync("npx", ["vite", "build"], { stdio: "inherit" });
  live(["deploy"]);
}

console.log(`
✅ 完了しました。次にやること:
  1. 変更された wrangler.toml をコミットして push（GitHub からの自動デプロイで同じ DB を使うため）
       git add wrangler.toml && git commit -m "Cloudflare の D1 ID を設定" && git push
  2. 表示された URL を開き、最初の経営メンバーを登録して 2段階認証を設定
  3. （任意）メール送信: npx wrangler secret put RESEND_API_KEY
     （任意）Slack 通知 : npx wrangler secret put SLACK_WEBHOOK_URL
  4. GitHub の Settings → Secrets and variables → Actions に CLOUDFLARE_API_TOKEN / CLOUDFLARE_ACCOUNT_ID を登録`);
