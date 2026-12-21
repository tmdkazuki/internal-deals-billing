-- 通知を「招待」「パスワード再設定」「期限アラート」に分けて送信元・返信先を設定できるようにする
-- （空なら共通の mail_from／mail_reply_notice を使う）
INSERT OR IGNORE INTO settings (key, value) VALUES
  ('mail_from_invite', ''), ('mail_reply_invite', ''),
  ('mail_from_reset', ''),  ('mail_reply_reset', ''),
  ('mail_from_alert', ''),  ('mail_reply_alert', '');
