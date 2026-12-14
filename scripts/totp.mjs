// 2段階認証の6桁コードを表示（ローカル開発・デモ用）
// 使い方: npm run totp            … デモ用シークレットのコード
//         npm run totp -- <SECRET> … 任意のシークレットのコード
import { createHmac } from "node:crypto";
const secret = (process.argv[2] || "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP").toUpperCase().replace(/\s|=/g, "");
const A = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
let bits = 0, val = 0; const key = [];
for (const ch of secret) { val = (val << 5) | A.indexOf(ch); bits += 5; if (bits >= 8) { key.push((val >>> (bits - 8)) & 255); bits -= 8; } }
const now = Date.now() / 1000;
const step = Math.floor(now / 30);
const msg = Buffer.alloc(8); msg.writeUInt32BE(Math.floor(step / 2 ** 32), 0); msg.writeUInt32BE(step >>> 0, 4);
const h = createHmac("sha1", Buffer.from(key)).update(msg).digest(); const o = h[h.length - 1] & 15;
const code = String((((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3]) % 1e6).padStart(6, "0");
console.log(`${code}（あと ${30 - Math.floor(now % 30)} 秒有効）`);
