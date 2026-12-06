import { EmailError } from './input';
import type { EmailDb } from './store';

export interface SavedAudience { id: string; name: string; sql: string; createdAt: string; updatedAt: string }
interface Raw { id: string; name: string; sql: string; created_at: string; updated_at: string }
const row = (r: Raw): SavedAudience => ({ id: r.id, name: r.name, sql: r.sql, createdAt: r.created_at, updatedAt: r.updated_at });
const TAKEN = 'An audience with that name already exists. Pick another name.';
const unique = (e: unknown) => e instanceof Error && /UNIQUE/i.test(e.message) ? new EmailError(TAKEN) : e;

export async function listAudiences(db: EmailDb): Promise<SavedAudience[]> {
  const { results } = await db.prepare(`SELECT id, name, sql, created_at, updated_at FROM email_audiences ORDER BY name COLLATE NOCASE LIMIT 500`).all<Raw>();
  return results.map(row);
}

/** Creates the audience when `id` is null, otherwise renames it or replaces its query. */
export async function saveAudience(db: EmailDb, input: { id: string | null; name: string; sql: string }, now = new Date()): Promise<SavedAudience> {
  const at = now.toISOString();
  try {
    if (!input.id) {
      const id = crypto.randomUUID();
      await db.prepare(`INSERT INTO email_audiences (id, name, sql, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`).bind(id, input.name, input.sql, at, at).run();
      return { id, name: input.name, sql: input.sql, createdAt: at, updatedAt: at };
    }
    const saved = await db.prepare(`UPDATE email_audiences SET name = ?, sql = ?, updated_at = ? WHERE id = ? RETURNING id, name, sql, created_at, updated_at`).bind(input.name, input.sql, at, input.id).first<Raw>();
    if (!saved) throw new EmailError('That saved audience no longer exists.');
    return row(saved);
  } catch (e) { throw unique(e); }
}

export async function deleteAudience(db: EmailDb, id: string): Promise<void> {
  await db.prepare(`DELETE FROM email_audiences WHERE id = ?`).bind(id).run();
}
