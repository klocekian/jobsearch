import { getDb, plainRow } from "./index";
import type { Row } from "@libsql/client";

export interface UserRow {
  id: number;
  email: string;
  name: string;
  anthropic_token: string | null;
  refresh_token: string | null;
  token_expires: number | null;
  profile_data: string | null;
  /** Stamped into MCP OAuth tokens; bumping it revokes every one issued so far. */
  mcp_oauth_epoch: number;
  mcp_last_used_at: string | null;
  created_at: string;
  updated_at: string;
}

const rowToUser = (row: Row) => plainRow<UserRow>(row);

export async function getUserById(id: number): Promise<UserRow | undefined> {
  const db = await getDb();
  const result = await db.execute({ sql: "SELECT * FROM users WHERE id = ?", args: [id] });
  return result.rows[0] ? rowToUser(result.rows[0]) : undefined;
}

export async function getUserByEmail(email: string): Promise<UserRow | undefined> {
  const db = await getDb();
  const result = await db.execute({ sql: "SELECT * FROM users WHERE email = ?", args: [email] });
  return result.rows[0] ? rowToUser(result.rows[0]) : undefined;
}

export async function upsertUser(data: {
  email: string;
  name: string;
  anthropic_token?: string;
  refresh_token?: string;
  token_expires?: number;
}): Promise<UserRow> {
  const db = await getDb();
  const existing = await getUserByEmail(data.email);
  if (existing) {
    await db.execute({
      sql: `UPDATE users SET name = ?, anthropic_token = COALESCE(?, anthropic_token),
            refresh_token = COALESCE(?, refresh_token), token_expires = COALESCE(?, token_expires),
            updated_at = datetime('now') WHERE id = ?`,
      args: [data.name, data.anthropic_token ?? null, data.refresh_token ?? null, data.token_expires ?? null, existing.id],
    });
    return (await getUserById(existing.id))!;
  }
  const result = await db.execute({
    sql: "INSERT INTO users (email, name, anthropic_token, refresh_token, token_expires) VALUES (?, ?, ?, ?, ?) RETURNING *",
    args: [data.email, data.name, data.anthropic_token ?? null, data.refresh_token ?? null, data.token_expires ?? null],
  });
  return rowToUser(result.rows[0]);
}

export async function updateUserTokens(id: number, tokens: {
  anthropic_token: string;
  refresh_token?: string;
  token_expires?: number;
}): Promise<void> {
  const db = await getDb();
  await db.execute({
    sql: `UPDATE users SET anthropic_token = ?, refresh_token = COALESCE(?, refresh_token),
          token_expires = ?, updated_at = datetime('now') WHERE id = ?`,
    args: [tokens.anthropic_token, tokens.refresh_token ?? null, tokens.token_expires ?? null, id],
  });
}

/** Forget the user's Claude sign-in or pasted Claude key (the older place a Claude key was kept). */
export async function clearUserTokens(id: number): Promise<void> {
  const db = await getDb();
  await db.execute({
    sql: `UPDATE users SET anthropic_token = NULL, refresh_token = NULL, token_expires = NULL,
          updated_at = datetime('now') WHERE id = ?`,
    args: [id],
  });
}

export async function getProfileData(id: number): Promise<Record<string, unknown> | null> {
  const user = await getUserById(id);
  if (!user?.profile_data) return null;
  try { return JSON.parse(user.profile_data); } catch { return null; }
}

export async function updateProfileData(id: number, data: string): Promise<void> {
  const db = await getDb();
  await db.execute({
    sql: "UPDATE users SET profile_data = ?, updated_at = datetime('now') WHERE id = ?",
    args: [data, id],
  });
}

/** Revoke every MCP OAuth token issued to this user. Connected clients must sign in again. */
export async function bumpMcpOauthEpoch(id: number): Promise<void> {
  const db = await getDb();
  await db.execute({ sql: "UPDATE users SET mcp_oauth_epoch = mcp_oauth_epoch + 1, updated_at = datetime('now') WHERE id = ?", args: [id] });
}

export async function touchMcpUse(id: number): Promise<void> {
  const db = await getDb();
  await db.execute({ sql: "UPDATE users SET mcp_last_used_at = datetime('now') WHERE id = ?", args: [id] });
}
