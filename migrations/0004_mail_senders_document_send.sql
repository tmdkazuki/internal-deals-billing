-- 用途ごとの送信元・返信先（空なら通知用の mail_from を使う）
INSERT OR IGNORE INTO settings (key, value) VALUES
  ('mail_from_invoice', ''),    -- 請求書の送信元
  ('mail_reply_invoice', ''),   -- 請求書の返信先
  ('mail_from_contract', ''),   -- 契約書類の送信元
  ('mail_reply_contract', ''),  -- 契約書類の返信先
  ('mail_reply_notice', '');    -- 通知（招待・アラートなど）の返信先

-- 契約書類のメール送付の記録
ALTER TABLE documents ADD COLUMN sent_at TEXT;   -- 送付日時
ALTER TABLE documents ADD COLUMN sent_to TEXT;   -- 送付先
