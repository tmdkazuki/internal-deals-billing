-- 案件ごとの作業報告書・請求書の期限（NULL なら設定の既定値「翌月◯日」）
-- *_offset：対象月の何ヶ月後（0=当月, 1=翌月 …）、*_day：日（31=末日）
ALTER TABLE deals ADD COLUMN due_report_received_offset INTEGER;
ALTER TABLE deals ADD COLUMN due_report_received_day INTEGER;
ALTER TABLE deals ADD COLUMN due_report_sent_offset INTEGER;
ALTER TABLE deals ADD COLUMN due_report_sent_day INTEGER;
ALTER TABLE deals ADD COLUMN due_bp_invoice_offset INTEGER;
ALTER TABLE deals ADD COLUMN due_bp_invoice_day INTEGER;
ALTER TABLE deals ADD COLUMN due_client_invoice_offset INTEGER;
ALTER TABLE deals ADD COLUMN due_client_invoice_day INTEGER;
