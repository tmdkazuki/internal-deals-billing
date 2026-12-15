-- 案件の登録者（メンバーは自分が登録した案件だけ削除できる）
ALTER TABLE deals ADD COLUMN created_by INTEGER REFERENCES users(id);
-- 既存の案件は、操作ログの「登録」「コピー」から登録者を補完
UPDATE deals SET created_by = (
  SELECT a.user_id FROM audit_logs a
  WHERE a.entity = 'deals' AND a.entity_id = deals.id AND a.action IN ('deal.create', 'deal.copy')
  ORDER BY a.id LIMIT 1
);

-- 削除した案件（30日間は復元できる。期限を過ぎたら毎朝の処理で消す。操作ログは残る）
CREATE TABLE deleted_deals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  deal_id INTEGER NOT NULL,            -- 元の案件ID（復元時に同じIDで戻す）
  project_name TEXT,
  client_name TEXT,
  engineer_name TEXT,
  sales_owner_id INTEGER,
  resource_owner_id INTEGER,
  created_by INTEGER,
  snapshot TEXT NOT NULL,              -- 案件・月次・フォロー・紐づく書類IDの JSON
  deleted_by INTEGER REFERENCES users(id),
  deleted_at TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at TEXT NOT NULL
);
CREATE INDEX idx_deleted_deals_expires ON deleted_deals(expires_at);
