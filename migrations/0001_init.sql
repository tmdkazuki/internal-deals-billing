-- ============================================================
-- SES管理アプリ 初期スキーマ
-- 元表の列を「マスタ（案件=アサイン）」「月次」「フォロー」「書類」「請求書」に分解
-- ============================================================

-- ---------- 認証・権限 ----------
CREATE TABLE users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('member','manager','executive')),
  password_hash TEXT,
  password_salt TEXT,
  totp_secret TEXT,
  totp_enabled INTEGER NOT NULL DEFAULT 0,
  totp_last_step INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE sessions (
  id TEXT PRIMARY KEY,               -- トークンの SHA-256
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  mfa_passed INTEGER NOT NULL DEFAULT 0,
  expires_at TEXT NOT NULL,
  ip TEXT,
  user_agent TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_sessions_user ON sessions(user_id);

CREATE TABLE invites (
  token_hash TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  name TEXT NOT NULL,
  role TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ---------- マスタ ----------
-- 取引先（案件会社＝顧客、要員所属＝BP）
CREATE TABLE companies (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'client' CHECK (kind IN ('client','bp','both')),
  address TEXT,
  contact_name TEXT,
  contact_email TEXT,
  contact_phone TEXT,
  billing_email TEXT,              -- 請求書の送付先
  billing_to TEXT,                 -- 請求書の宛名（御中）
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 要員
CREATE TABLE engineers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  company_id INTEGER REFERENCES companies(id),  -- 要員所属（NULL=自社）
  contact_name TEXT,                            -- 要員担当者（BP側）
  contact_email TEXT,
  skills TEXT,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 案件（＝1要員×1案件のアサイン。元表の「1行」の固定部分）
CREATE TABLE deals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT,                                   -- 管理ID
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('planned','active','ended')),
  project_name TEXT NOT NULL,                  -- 案件名
  client_company_id INTEGER REFERENCES companies(id),  -- 案件会社
  client_contact TEXT,                         -- 案件担当者（先方）
  engineer_id INTEGER REFERENCES engineers(id),        -- 要員
  resource_contact TEXT,                       -- 要員担当者（BP側・上書き用）
  sales_owner_id INTEGER REFERENCES users(id), -- 案件担当（自社）
  resource_owner_id INTEGER REFERENCES users(id), -- 要員担当（自社）
  co_owner TEXT,                               -- 共同
  commercial_flow TEXT,                        -- 商流

  -- 金額（月額）
  price INTEGER NOT NULL DEFAULT 0,            -- 売上（単価）
  cost INTEGER NOT NULL DEFAULT 0,             -- 要員原価
  support_fee INTEGER NOT NULL DEFAULT 0,      -- 支援費金額
  support_fee_payee TEXT,                      -- 支援費支払先
  support_fee_pay_day TEXT,                    -- 支援費支払日
  sales_incentive_owner_id INTEGER REFERENCES users(id),    -- 案件側インセン担当（NULL=案件担当）
  sales_incentive_rate REAL NOT NULL DEFAULT 0,    -- 案件側インセン率（例 0.1 = 10%）
  resource_incentive_owner_id INTEGER REFERENCES users(id), -- 要員側インセン担当（NULL=要員担当）
  resource_incentive_rate REAL NOT NULL DEFAULT 0, -- 要員側インセン率
  incentive_pay_lag INTEGER NOT NULL DEFAULT 1,    -- 報酬支払月（対象月の何ヶ月後か）

  -- 精算（案件側＝売上 / 要員側＝原価）
  c_settle_lower REAL, c_settle_upper REAL, c_under_rate INTEGER, c_over_rate INTEGER,
  r_settle_lower REAL, r_settle_upper REAL, r_under_rate INTEGER, r_over_rate INTEGER,

  -- 支払いサイト（締め後、何ヶ月後の何日。31=末日）
  client_pay_month_offset INTEGER NOT NULL DEFAULT 1,
  client_pay_day INTEGER NOT NULL DEFAULT 31,
  resource_pay_month_offset INTEGER NOT NULL DEFAULT 1,
  resource_pay_day INTEGER NOT NULL DEFAULT 31,

  -- 案件側契約
  client_contract_start TEXT,
  client_contract_end TEXT,
  client_renewal_date TEXT,                    -- 案件側更新日（更新意思の確認期限）
  client_order_received_at TEXT,               -- 注文書受領（案件側→弊社）
  client_text_evidence TEXT,                   -- テキストエビデンス
  -- 要員側契約
  resource_contract_start TEXT,
  resource_contract_end TEXT,
  resource_renewal_date TEXT,
  resource_order_sent_at TEXT,                 -- 注文書送付（弊社→BP・要員側）
  resource_text_evidence TEXT,

  renewal_status TEXT NOT NULL DEFAULT '未確認', -- 更新対応（未確認/調整中/継続/終了）
  contract_docs_due TEXT,                      -- 契約書類完了期限
  submit_rules TEXT,                           -- 提出先・提出ルール
  report_send_required INTEGER NOT NULL DEFAULT 0, -- 作業報告書を案件側へ送付するか
  report_send_condition TEXT,                  -- 報告書送付の条件
  other_conditions TEXT,                       -- 条件・その他条件
  source_ref TEXT,                             -- 元表No./元表行（移行時の照合用）
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_deals_owner ON deals(sales_owner_id, resource_owner_id);

-- 月次（対象月ごと。稼働時間・実績金額・経理タスク）
CREATE TABLE monthly (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  deal_id INTEGER NOT NULL REFERENCES deals(id) ON DELETE CASCADE,
  month TEXT NOT NULL,                         -- 'YYYY-MM'
  work_hours REAL,
  sales_amount INTEGER,                        -- 精算後売上（NULL=自動計算）
  cost_amount INTEGER,                         -- 精算後原価（NULL=自動計算）
  extra_cost INTEGER NOT NULL DEFAULT 0,       -- 追加原価
  support_fee INTEGER,                         -- NULL=案件の支援費
  incentive_pay_month TEXT,                    -- 報酬支払月（予定・調整）

  report_received_at TEXT,  report_received_due TEXT,   -- 作業報告書受領（要員側→弊社）
  report_sent_at TEXT,      report_sent_due TEXT,       -- 作業報告書送付（弊社→案件側）
  bp_invoice_received_at TEXT, bp_invoice_due TEXT,     -- BP請求書受領
  client_invoice_sent_at TEXT, client_invoice_due TEXT, -- 顧客請求書 発行・送付
  invoice_id INTEGER REFERENCES invoices(id),
  confirmed INTEGER NOT NULL DEFAULT 0,        -- 入力確認
  notes TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (deal_id, month)
);
-- パスワード再設定
CREATE TABLE password_resets (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  used_at TEXT
);
CREATE INDEX idx_monthly_month ON monthly(month);

-- フォロー（案件側・要員側の毎月の連絡と記録＝ヒアリング内容）
CREATE TABLE followups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  deal_id INTEGER NOT NULL REFERENCES deals(id) ON DELETE CASCADE,
  month TEXT NOT NULL,
  side TEXT NOT NULL CHECK (side IN ('client','resource')),
  owner_id INTEGER REFERENCES users(id),
  contact_person TEXT,                         -- 連絡先（先方）
  contact_due TEXT, contacted_at TEXT,
  record_due TEXT,  recorded_at TEXT,
  duties TEXT,            -- 担当業務
  headcount_plan TEXT,    -- 増員予定
  commercial_flow TEXT,   -- 商流
  phase TEXT,             -- フェーズ
  market_price TEXT,      -- 市場感・単価
  budget_kpi TEXT,        -- 予算・KGI/KPI
  impression TEXT,        -- 所感
  notes TEXT,             -- 備考
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (deal_id, month, side)
);

-- 新規案件・要員のヒアリング（商談パイプライン）
CREATE TABLE hearings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL DEFAULT 'project' CHECK (kind IN ('project','engineer')),
  status TEXT NOT NULL DEFAULT 'ヒアリング中',
  title TEXT NOT NULL,
  company_id INTEGER REFERENCES companies(id),
  company_name TEXT,
  contact TEXT,
  owner_id INTEGER REFERENCES users(id),
  background TEXT,          -- 背景・目的
  description TEXT,         -- 業務内容
  skills_required TEXT,
  skills_nice TEXT,
  headcount INTEGER,
  start_date TEXT,
  period TEXT,
  location TEXT,
  remote TEXT,
  price_min INTEGER,
  price_max INTEGER,
  settlement TEXT,          -- 精算幅
  payment_site TEXT,
  commercial_flow TEXT,
  interviews TEXT,          -- 面談回数
  restrictions TEXT,        -- 外国籍・年齢・個人事業主可否など
  decision_maker TEXT,
  competitors TEXT,
  budget_kpi TEXT,
  next_action TEXT,
  next_action_date TEXT,
  notes TEXT,
  deal_id INTEGER REFERENCES deals(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 契約書類（基本契約書・NDA・個別契約・注文書…）。ファイルは R2
CREATE TABLE documents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  doc_type TEXT NOT NULL,      -- 基本契約書/秘密保持契約書/個別契約書/注文書/注文請書/作業報告書/その他
  side TEXT CHECK (side IN ('client','resource')),
  company_id INTEGER REFERENCES companies(id),
  deal_id INTEGER REFERENCES deals(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT '締結済',  -- 未着手/送付済/締結済/失効
  signed_date TEXT,
  valid_from TEXT,
  valid_to TEXT,
  r2_key TEXT,
  filename TEXT,
  content_type TEXT,
  size INTEGER,
  notes TEXT,
  uploaded_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_documents_company ON documents(company_id);
CREATE INDEX idx_documents_deal ON documents(deal_id);

-- 請求書（マネージャー以上）
CREATE TABLE invoices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  number TEXT NOT NULL UNIQUE,
  company_id INTEGER NOT NULL REFERENCES companies(id),
  month TEXT NOT NULL,
  issue_date TEXT NOT NULL,
  due_date TEXT NOT NULL,
  subject TEXT,
  subtotal INTEGER NOT NULL DEFAULT 0,
  tax INTEGER NOT NULL DEFAULT 0,
  total INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','issued','sent','paid','void')),
  issued_at TEXT,
  issued_by INTEGER REFERENCES users(id),
  sent_at TEXT,
  sent_to TEXT,
  paid_at TEXT,
  notes TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE invoice_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  deal_id INTEGER REFERENCES deals(id),
  monthly_id INTEGER REFERENCES monthly(id),
  description TEXT NOT NULL,
  quantity REAL NOT NULL DEFAULT 1,
  unit TEXT NOT NULL DEFAULT '式',
  unit_price INTEGER NOT NULL DEFAULT 0,
  amount INTEGER NOT NULL DEFAULT 0,
  sort INTEGER NOT NULL DEFAULT 0
);

-- 設定（自社情報・振込先・期限の既定値）
CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT
);
INSERT INTO settings (key, value) VALUES
  ('company_name', ''),
  ('company_address', ''),
  ('company_tel', ''),
  ('registration_no', ''),          -- 適格請求書発行事業者登録番号
  ('bank_info', ''),
  ('invoice_prefix', 'INV'),
  ('tax_rate', '0.1'),
  ('due_report_received', '3'),     -- 翌月何日までに作業報告書を受領
  ('due_report_sent', '5'),
  ('due_bp_invoice', '5'),
  ('due_client_invoice', '7'),
  ('due_contact', '20'),            -- 当月何日までにフォロー連絡
  ('due_record', '25'),             -- 当月何日までにフォロー記録
  ('renewal_alert_days', '45'),     -- 契約終了の何日前から更新アラート
  ('alert_email', ''),
  ('billing_user_id', ''),          -- 顧客への請求書送付の担当（自社）
  ('soon_days', '3');               -- 期限の何日前から「まもなく」と出すか              -- アラートのまとめを送る宛先（任意）

-- 操作ログ
CREATE TABLE audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER,
  action TEXT NOT NULL,
  entity TEXT,
  entity_id INTEGER,
  detail TEXT,
  ip TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
