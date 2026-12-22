-- 取引先ごとに秘密保持契約書（NDA）が必要か（1=必要, 0=不要）。基本契約書は常に必要
ALTER TABLE companies ADD COLUMN nda_required INTEGER NOT NULL DEFAULT 1;
