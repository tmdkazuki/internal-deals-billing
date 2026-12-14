// ローカル（wrangler dev）のデータベースにデモデータを入れる。本番（--remote）には絶対に入れない
// 使い方: npm run seed        … 空のローカル DB にデモユーザー・取引先・要員・案件を投入
//         npm run seed -- --reset … ローカル DB を消して作り直してから投入
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { webcrypto as crypto } from "node:crypto";

export const DEMO_TOTP_SECRET = "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP"; // デモ専用。本番では各自が QR で登録する
export const DEMO_PASSWORD = "DemoPassw0rd!";
const USERS = [
  ["exec@example.com", "友田（経営）", "executive"],
  ["manager@example.com", "内竹（マネージャー）", "manager"],
  ["member@example.com", "板倉（メンバー）", "member"],
];

const wrangler = (...args) => execFileSync("npx", ["wrangler", ...args], { stdio: ["ignore", "pipe", "inherit"], encoding: "utf8" });

async function hash(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: 100_000 }, key, 256);
  const hex = (b) => Buffer.from(b).toString("hex");
  return { hash: hex(bits), salt: hex(salt) };
}
const q = (v) => (v == null ? "NULL" : typeof v === "number" ? String(v) : `'${String(v).replace(/'/g, "''")}'`);
const ym = (offset = 0) => { const d = new Date(Date.now() + 9 * 3600e3); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + offset); return d.toISOString().slice(0, 7); };

if (process.argv.includes("--remote")) { console.error("seed はローカル専用です"); process.exit(1); }
if (process.argv.includes("--reset")) {
  rmSync(".wrangler/state/v3/d1", { recursive: true, force: true });
  console.log("ローカル DB を削除しました");
}
wrangler("d1", "migrations", "apply", "ses_db", "--local");

const count = JSON.parse(wrangler("d1", "execute", "ses_db", "--local", "--json", "--command", "SELECT COUNT(*) AS n FROM users"))[0].results[0].n;
if (count > 0) { console.log("ローカル DB にはすでにユーザーがいます。作り直す場合は npm run seed -- --reset"); process.exit(0); }

const sql = [];
for (const [email, name, role] of USERS) {
  const h = await hash(DEMO_PASSWORD);
  sql.push(`INSERT INTO users (email, name, role, password_hash, password_salt, totp_secret, totp_enabled) VALUES (${q(email)}, ${q(name)}, ${q(role)}, ${q(h.hash)}, ${q(h.salt)}, ${q(DEMO_TOTP_SECRET)}, 1);`);
}
const start = `${ym(-3)}-01`;
sql.push(
  `INSERT INTO companies (name, kind, contact_name, billing_email, billing_to) VALUES ('株式会社サンプル商事', 'client', '山田', 'billing@sample.example', '株式会社サンプル商事'), ('テックエンド株式会社', 'client', '佐々木', 'ap@techend.example', NULL), ('BPパートナーズ株式会社', 'bp', '鈴木', NULL, NULL);`,
  `INSERT INTO engineers (name, company_id, contact_name, skills) VALUES ('佐藤 太郎', 3, '鈴木', 'PMO / 要件定義'), ('高橋 花子', 3, '鈴木', 'Java / Spring'), ('田中 一郎', NULL, NULL, 'React / TypeScript');`,
  `INSERT INTO deals (code, status, project_name, client_company_id, client_contact, engineer_id, sales_owner_id, resource_owner_id, price, cost, support_fee, support_fee_payee, sales_incentive_rate, resource_incentive_rate, c_settle_lower, c_settle_upper, r_settle_lower, r_settle_upper, client_contract_start, client_contract_end, resource_contract_start, resource_contract_end, client_order_received_at, resource_order_sent_at, report_send_required, commercial_flow) VALUES
    ('D-001', 'active', '基幹システム刷新 PMO支援', 1, '山田', 1, 1, 3, 800000, 650000, 10000, '紹介元A社', 0.1, 0.1, 140, 180, 140, 180, ${q(start)}, ${q(ym(1) + "-28")}, ${q(start)}, ${q(ym(1) + "-28")}, ${q(start)}, ${q(start)}, 1, 'エンド → 弊社 → BP'),
    ('D-002', 'active', 'ECサイト リプレイス', 2, '佐々木', 2, 2, 3, 750000, 600000, 0, NULL, 0.1, 0.1, 140, 180, 140, 180, ${q(start)}, ${q(ym(5) + "-30")}, ${q(start)}, ${q(ym(5) + "-30")}, ${q(start)}, NULL, 0, '元請 → 弊社 → BP'),
    ('D-003', 'active', '社内ポータル フロント開発', 1, '山田', 3, 2, 2, 700000, 450000, 0, NULL, 0.1, 0.05, 140, 180, NULL, NULL, ${q(start)}, ${q(ym(2) + "-28")}, ${q(start)}, ${q(ym(2) + "-28")}, ${q(start)}, ${q(start)}, 0, 'エンド → 弊社');`,
  `INSERT INTO hearings (kind, status, title, company_name, contact, owner_id, description, skills_required, headcount, price_min, price_max, next_action, next_action_date) VALUES
    ('project', 'ヒアリング中', 'データ基盤構築 エンジニア', '株式会社ニューデータ', '中村', 3, 'BigQuery を使ったデータ基盤の構築', 'SQL / Python 3年以上', 2, 650000, 800000, '要員候補を提案', ${q(ym(0) + "-20")}),
    ('project', '提案中', 'インフラ運用 リーダー', 'テックエンド株式会社', '佐々木', 2, 'AWS 運用チームのリーダー', 'AWS / Terraform', 1, 800000, 900000, '面談日程の調整', ${q(ym(0) + "-25")});`,
  `UPDATE settings SET value = 'デモ株式会社' WHERE key = 'company_name';`,
  `UPDATE settings SET value = '東京都千代田区1-1-1' WHERE key = 'company_address';`,
  `UPDATE settings SET value = '○○銀行 本店 普通 1234567 デモ（カ' WHERE key = 'bank_info';`,
  `UPDATE settings SET value = '1' WHERE key = 'billing_user_id';`,
);
const dir = mkdtempSync(join(tmpdir(), "ses-seed-"));
const file = join(dir, "seed.sql");
writeFileSync(file, sql.join("\n"));
wrangler("d1", "execute", "ses_db", "--local", "--file", file);
rmSync(dir, { recursive: true, force: true });

console.log(`
デモデータを入れました（ローカルのみ）。
  ログイン      : ${USERS.map((u) => `${u[0]}（${u[2]}）`).join(" / ")}
  パスワード    : ${DEMO_PASSWORD}
  2段階認証     : npm run totp で今のコードを表示
起動: npm run dev → http://localhost:8787
月次行は画面の「月次行を作成」か、設定の「アラートを今すぐ送る」で作られます。`);
