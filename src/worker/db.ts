import type { Ctx, Env } from "./env";

export async function all<T = any>(db: D1Database, sql: string, ...params: unknown[]): Promise<T[]> {
  const r = await db.prepare(sql).bind(...params).all<T>();
  return r.results ?? [];
}
export async function first<T = any>(db: D1Database, sql: string, ...params: unknown[]): Promise<T | null> {
  return (await db.prepare(sql).bind(...params).first<T>()) ?? null;
}
export async function run(db: D1Database, sql: string, ...params: unknown[]) {
  return db.prepare(sql).bind(...params).run();
}

/** 許可した列だけを使って INSERT / UPDATE を組み立てる（SQL インジェクション対策） */
export function pick(body: Record<string, unknown>, allowed: readonly string[]) {
  const out: Record<string, unknown> = {};
  for (const k of allowed) {
    if (k in body) {
      const v = body[k];
      out[k] = v === "" || v === undefined ? null : v;
    }
  }
  return out;
}

export async function insert(db: D1Database, table: string, data: Record<string, unknown>) {
  const keys = Object.keys(data);
  const sql = `INSERT INTO ${table} (${keys.join(",")}) VALUES (${keys.map(() => "?").join(",")})`;
  const r = await db.prepare(sql).bind(...keys.map((k) => data[k])).run();
  return Number(r.meta.last_row_id);
}

export async function update(db: D1Database, table: string, id: number, data: Record<string, unknown>, touch = true) {
  const keys = Object.keys(data);
  if (!keys.length) return;
  const sets = keys.map((k) => `${k} = ?`);
  if (touch) sets.push("updated_at = datetime('now')");
  await db.prepare(`UPDATE ${table} SET ${sets.join(", ")} WHERE id = ?`).bind(...keys.map((k) => data[k]), id).run();
}

export async function getSettings(env: Env): Promise<Record<string, string>> {
  const rows = await all<{ key: string; value: string }>(env.DB, "SELECT key, value FROM settings");
  return Object.fromEntries(rows.map((r) => [r.key, r.value ?? ""]));
}

export async function audit(c: Ctx, action: string, entity?: string, entityId?: number | null, detail?: unknown) {
  const user = c.get("user");
  await run(
    c.env.DB,
    "INSERT INTO audit_logs (user_id, action, entity, entity_id, detail, ip) VALUES (?,?,?,?,?,?)",
    user?.id ?? null,
    action,
    entity ?? null,
    entityId ?? null,
    detail === undefined ? null : JSON.stringify(detail).slice(0, 4000),
    c.req.header("cf-connecting-ip") ?? null,
  );
}
