-- インセン率を「個人ごと（案件側・要員側）」＋「案件ごとの上書き」に、支援費の支払日を支払いサイト形式に

-- 個人ごとのインセン率（NULL = 全体の既定値）
ALTER TABLE users ADD COLUMN incentive_sales_rate REAL;
ALTER TABLE users ADD COLUMN incentive_resource_rate REAL;

-- 案件ごとの上書き（NULL = 個人の率を使う）
ALTER TABLE deals ADD COLUMN sales_incentive_rate_override REAL;
ALTER TABLE deals ADD COLUMN resource_incentive_rate_override REAL;
UPDATE deals SET
  sales_incentive_rate_override = NULLIF(sales_incentive_rate, 0),
  resource_incentive_rate_override = NULLIF(resource_incentive_rate, 0);

-- 支援費の支払いサイト（対象月末締め → 何ヶ月後の何日。31=末日）
ALTER TABLE deals ADD COLUMN support_fee_pay_offset INTEGER NOT NULL DEFAULT 1;
ALTER TABLE deals ADD COLUMN support_fee_pay_dom INTEGER NOT NULL DEFAULT 31;

INSERT OR IGNORE INTO settings (key, value) VALUES
  ('default_sales_incentive_rate', '0'),
  ('default_resource_incentive_rate', '0'),
  ('mail_from', '');   -- 送信元（空なら wrangler.toml の MAIL_FROM）
