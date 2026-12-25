/**
 * Appends a row to audit_log. Pass the transaction client as `db` when the
 * action is part of a transaction, so the audit row commits or rolls back
 * with it.
 */
export async function audit(db, { actor, action, entityType, entityId, details, req }) {
  await db.query(
    `INSERT INTO audit_log (actor_id, actor_role, action, entity_type, entity_id, details, ip, user_agent)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      actor?.id ?? null,
      actor?.role ?? null,
      action,
      entityType ?? null,
      entityId == null ? null : String(entityId),
      details ?? {},
      req?.ip ?? null,
      req?.get?.('user-agent')?.slice(0, 300) ?? null,
    ],
  );
}
