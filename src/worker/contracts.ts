// 契約書類がそろっているかの判定（SQL の部品）
// - 取引先：基本契約書は必須、秘密保持契約書は companies.nda_required = 1 のときだけ必須
//   「締結済」で、有効期間の終了日が過ぎていないものを有効とみなす
// - 案件：案件側（受注）・要員側（委託）それぞれに「注文書」か「個別契約書」が必要
//   「締結済」か「送付済」で、有効期間の終了日が過ぎていないものを有効とみなす。側が未設定の書類は案件側として数える
//   要員側も必須（要員が自社でも必要として扱う）

const TODAY = "date('now', '+9 hours')";

/** 取引先 col（会社 ID の式）に、締結済みで有効な doc_type があれば 1 */
export const companyDocSql = (col: string, docType: "基本契約書" | "秘密保持契約書") =>
  `EXISTS (SELECT 1 FROM documents x WHERE x.company_id = ${col} AND x.doc_type = '${docType}' AND x.status = '締結済' AND (x.valid_to IS NULL OR x.valid_to >= ${TODAY}))`;

/** 案件 d の side 側の注文書・個別契約書（「種類|日付」。無ければ NULL） */
export const orderDocSql = (side: "client" | "resource") =>
  `(SELECT x.doc_type || '|' || COALESCE(x.signed_date, '') || '|' || COALESCE(x.valid_to, '') FROM documents x
     WHERE x.deal_id = d.id AND COALESCE(x.side, 'client') = '${side}' AND x.doc_type IN ('注文書', '個別契約書') AND x.status IN ('締結済', '送付済')
       AND (x.valid_to IS NULL OR x.valid_to >= ${TODAY})
     ORDER BY COALESCE(x.valid_to, '9999') DESC LIMIT 1)`;

/** deals d・engineers e が JOIN 済みの SELECT に足す列 */
export const DEAL_CONTRACT_COLUMNS = `
  ${orderDocSql("client")} AS client_order_doc,
  ${orderDocSql("resource")} AS resource_order_doc,
  1 AS resource_order_required,
  ${companyDocSql("d.client_company_id", "基本契約書")} AS client_has_basic,
  ${companyDocSql("d.client_company_id", "秘密保持契約書")} AS client_has_nda,
  (SELECT nda_required FROM companies WHERE id = d.client_company_id) AS client_nda_required,
  ${companyDocSql("e.company_id", "基本契約書")} AS bp_has_basic,
  ${companyDocSql("e.company_id", "秘密保持契約書")} AS bp_has_nda,
  (SELECT nda_required FROM companies WHERE id = e.company_id) AS bp_nda_required`;
