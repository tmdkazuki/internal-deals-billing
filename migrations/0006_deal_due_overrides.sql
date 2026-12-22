-- 案件ごとの作業報告書・請求書の期限（NULL なら設定の既定値「翌月◯日」）
-- *_offset：対象月の何ヶ月後（0=当月, 1=翌月 …）、*_day：日（31=末日）、*_time：時刻 HH:MM（空なら時刻の指定なし）
ALTER TABLE deals ADD COLUMN due_report_received_offset INTEGER;
ALTER TABLE deals ADD COLUMN due_report_received_day INTEGER;
ALTER TABLE deals ADD COLUMN due_report_sent_offset INTEGER;
ALTER TABLE deals ADD COLUMN due_report_sent_day INTEGER;
ALTER TABLE deals ADD COLUMN due_bp_invoice_offset INTEGER;
ALTER TABLE deals ADD COLUMN due_bp_invoice_day INTEGER;
ALTER TABLE deals ADD COLUMN due_client_invoice_offset INTEGER;
ALTER TABLE deals ADD COLUMN due_client_invoice_day INTEGER;
ALTER TABLE deals ADD COLUMN due_report_received_time TEXT;
ALTER TABLE deals ADD COLUMN due_report_sent_time TEXT;
ALTER TABLE deals ADD COLUMN due_bp_invoice_time TEXT;
ALTER TABLE deals ADD COLUMN due_client_invoice_time TEXT;
-- 月次ごとの期限の時刻（案件の時刻から作る。月次画面で個別に変えられる）
ALTER TABLE monthly ADD COLUMN report_received_due_time TEXT;
ALTER TABLE monthly ADD COLUMN report_sent_due_time TEXT;
ALTER TABLE monthly ADD COLUMN bp_invoice_due_time TEXT;
ALTER TABLE monthly ADD COLUMN client_invoice_due_time TEXT;
