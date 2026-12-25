-- 精算単位（分。0・空欄なら丸めない）と精算：固定（1 なら稼働時間にかかわらず単価のまま）。案件側・要員側それぞれ
ALTER TABLE deals ADD COLUMN c_settle_unit INTEGER;
ALTER TABLE deals ADD COLUMN c_settle_fixed INTEGER NOT NULL DEFAULT 0;
ALTER TABLE deals ADD COLUMN r_settle_unit INTEGER;
ALTER TABLE deals ADD COLUMN r_settle_fixed INTEGER NOT NULL DEFAULT 0;
