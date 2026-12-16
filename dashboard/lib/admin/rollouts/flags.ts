import 'server-only';
import { sql } from 'drizzle-orm';
import type { AppDb } from '@/lib/admin/db/client';
import type { AdminUser } from '@/lib/admin/operator';
import {
  DEFAULT_READER,
  MEAL_PIPELINE,
  readerSchema,
  type ReaderConfig,
  ROLLOUTS_MISSING,
  type FeatureFlagAuditRecord,
  type FeatureFlagRecord,
  type FeatureFlagSnapshot,
  type FeatureFlagUser,
  type UpdateRolloutInput,
} from './shared';

export class RolloutError extends Error {
  readonly status: number;
  readonly code?: string;
  constructor(message: string, status = 400, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

interface RawFlagRow {
  reader_config?: unknown;
  key: string;
  label: string;
  description: string;
  enabled: boolean;
  rollout_pct: number;
  allow_user_ids: string[] | null;
  deny_user_ids: string[] | null;
  updated_at: string | Date;
  updated_by_email: string | null;
}

interface RawAuditRow {
  id: string;
  flag_key: string;
  admin_email: string;
  action: 'update' | 'undo';
  reason: string;
  before_state: FeatureFlagSnapshot | string;
  after_state: FeatureFlagSnapshot | string;
  undone_at: string | Date | null;
  undone_by_email: string | null;
  created_at: string | Date;
}

function parseUuidArray(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw.map((v) => String(v));
  if (typeof raw === 'string' && raw.startsWith('{') && raw.endsWith('}')) {
    const inner = raw.slice(1, -1).trim();
    if (!inner) return [];
    return inner.split(',').map((s) => s.replace(/^"|"$/g, '').trim()).filter(Boolean);
  }
  return [];
}

// SELECT * distinguishes databases before the migration from a NULL (default) reader.
function readerState(row: RawFlagRow) {
  if (row.key !== MEAL_PIPELINE || !('reader_config' in row)) return {};
  return { readerConfig: readerSchema.safeParse(row.reader_config).data ?? DEFAULT_READER };
}

function readerAssignment(config?: ReaderConfig) {
  return config ? sql`reader_config = ${JSON.stringify(config)}::jsonb,` : sql``;
}

function parseSnapshot(raw: FeatureFlagSnapshot | string): FeatureFlagSnapshot {
  const obj = typeof raw === 'string' ? (JSON.parse(raw) as Partial<FeatureFlagSnapshot>) : raw;
  return {
    ...(obj.readerConfig && { readerConfig: readerSchema.parse(obj.readerConfig) }),
    enabled: Boolean(obj.enabled),
    rolloutPct: Number(obj.rolloutPct ?? 0),
    allowUserIds: parseUuidArray(obj.allowUserIds),
    denyUserIds: parseUuidArray(obj.denyUserIds),
  };
}

function toIso(value: string | Date): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function uuidArraySql(ids: string[]) {
  if (ids.length === 0) return sql`'{}'::uuid[]`;
  return sql`ARRAY[${sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)}]::uuid[]`;
}

export async function featureFlagTablesExist(db: AppDb): Promise<boolean> {
  const [row] = (await db.execute(sql`
    SELECT count(*)::int AS n
    FROM information_schema.tables
    WHERE table_schema = 'public'
      AND table_name IN ('feature_flags', 'feature_flag_audit')
  `)) as unknown as { n: number }[];
  return Number(row?.n ?? 0) === 2;
}

async function resolveUserEmails(db: AppDb, ids: string[]): Promise<Map<string, string | null>> {
  const unique = Array.from(new Set(ids));
  const map = new Map<string, string | null>();
  if (unique.length === 0) return map;
  const rows = (await db.execute(sql`
    SELECT id::text AS id, email
    FROM auth.users
    WHERE id = ANY(${uuidArraySql(unique)})
  `)) as unknown as { id: string; email: string | null }[];
  for (const row of rows) map.set(row.id, row.email);
  return map;
}

async function resolveEmailsToUserIds(db: AppDb, emails: string[]): Promise<string[]> {
  if (emails.length === 0) return [];
  const rows = (await db.execute(sql`
    SELECT id::text AS id, lower(email) AS email
    FROM auth.users
    WHERE lower(email) IN (${sql.join(emails.map((e) => sql`${e}`), sql`, `)})
  `)) as unknown as { id: string; email: string }[];
  const byEmail = new Map(rows.map((r) => [r.email, r.id]));
  const missing = emails.filter((e) => !byEmail.has(e));
  if (missing.length > 0) {
    throw new RolloutError(
      `No Kallo account found for: ${missing.join(', ')}.`,
      400
    );
  }
  return emails.map((e) => byEmail.get(e)!);
}

export async function listFeatureFlags(db: AppDb): Promise<FeatureFlagRecord[]> {
  const rows = (await db.execute(sql`
    SELECT *
    FROM public.feature_flags
    ORDER BY key ASC
  `)) as unknown as RawFlagRow[];

  const allIds = rows.flatMap((r) => [
    ...parseUuidArray(r.allow_user_ids),
    ...parseUuidArray(r.deny_user_ids),
  ]);
  const emailsById = await resolveUserEmails(db, allIds);
  const toUsers = (ids: string[]): FeatureFlagUser[] =>
    ids.map((userId) => ({ userId, email: emailsById.get(userId) ?? null }));

  return rows.map((row) => ({
    key: row.key,
    ...readerState(row),
    label: row.key === MEAL_PIPELINE ? 'Meal pipeline v3' : row.label,
    description: row.key === MEAL_PIPELINE
      ? 'Single-call meal analysis with Haiku 5.5 food matching.' : row.description,
    enabled: Boolean(row.enabled),
    rolloutPct: Number(row.rollout_pct),
    allowUsers: toUsers(parseUuidArray(row.allow_user_ids)),
    denyUsers: toUsers(parseUuidArray(row.deny_user_ids)),
    updatedAt: toIso(row.updated_at),
    updatedByEmail: row.updated_by_email,
  }));
}

export async function listFeatureFlagAudit(
  db: AppDb,
  limit = 25
): Promise<FeatureFlagAuditRecord[]> {
  const rows = (await db.execute(sql`
    SELECT id::text AS id, flag_key, admin_email, action, reason, before_state, after_state, undone_at, undone_by_email, created_at
    FROM public.feature_flag_audit
    ORDER BY created_at DESC
    LIMIT ${limit}
  `)) as unknown as RawAuditRow[];

  return rows.map((row) => ({
    id: row.id,
    flagKey: row.flag_key,
    adminEmail: row.admin_email,
    action: row.action,
    reason: row.reason,
    beforeState: parseSnapshot(row.before_state),
    afterState: parseSnapshot(row.after_state),
    undoneAt: row.undone_at ? toIso(row.undone_at) : null,
    undoneByEmail: row.undone_by_email,
    createdAt: toIso(row.created_at),
  }));
}

export async function updateFeatureFlag(
  admin: AdminUser,
  input: UpdateRolloutInput,
  deps: { db: AppDb; now?: () => Date }
): Promise<FeatureFlagRecord> {
  if (!(await featureFlagTablesExist(deps.db))) {
    throw new RolloutError(ROLLOUTS_MISSING, 503, 'ROLLOUTS_MISSING');
  }
  const overlap = input.allowEmails.filter((e) => input.denyEmails.includes(e));
  if (overlap.length > 0) {
    throw new RolloutError(
      `Cannot put the same account in both Always On and Always Off: ${overlap.join(', ')}.`,
      400
    );
  }
  const now = deps.now?.() ?? new Date();

  await deps.db.transaction(async (tx) => {
    const db = tx as unknown as AppDb;
    const [existing] = (await db.execute(sql`
      SELECT *
      FROM public.feature_flags
      WHERE key = ${input.key}
      FOR UPDATE
    `)) as unknown as RawFlagRow[];
    if (!existing) {
      throw new RolloutError(`Feature flag "${input.key}" was not found.`, 404);
    }

    if (input.expectedUpdatedAt && input.expectedUpdatedAt !== toIso(existing.updated_at)) {
      throw new RolloutError('This rollout changed. Reload before saving.', 409);
    }

    const before: FeatureFlagSnapshot = {
      ...readerState(existing),
      enabled: Boolean(existing.enabled),
      rolloutPct: Number(existing.rollout_pct),
      allowUserIds: parseUuidArray(existing.allow_user_ids),
      denyUserIds: parseUuidArray(existing.deny_user_ids),
    };
    if (input.readerConfig && !before.readerConfig) {
      throw new RolloutError('The meal reader migration is required before saving settings.', 503);
    }
    const after: FeatureFlagSnapshot = {
      ...readerState(existing),
      ...(input.readerConfig && { readerConfig: input.readerConfig }),
      enabled: input.enabled,
      rolloutPct: input.rolloutPct,
      allowUserIds: input.keepOverrides ? before.allowUserIds : await resolveEmailsToUserIds(db, input.allowEmails),
      denyUserIds: input.keepOverrides ? before.denyUserIds : await resolveEmailsToUserIds(db, input.denyEmails),
    };

    await db.execute(sql`
      UPDATE public.feature_flags
      SET enabled = ${after.enabled},
          rollout_pct = ${after.rolloutPct},
          allow_user_ids = ${uuidArraySql(after.allowUserIds)},
          deny_user_ids = ${uuidArraySql(after.denyUserIds)},
          ${readerAssignment(input.readerConfig)}
          updated_at = ${now.toISOString()}::timestamptz,
          updated_by_email = ${admin.email}
      WHERE key = ${input.key}
    `);

    await db.execute(sql`
      INSERT INTO public.feature_flag_audit (
        id, flag_key, admin_user_id, admin_email, action, reason, before_state, after_state, created_at
      ) VALUES (
        ${crypto.randomUUID()}::uuid,
        ${input.key},
        ${admin.id}::uuid,
        ${admin.email},
        'update',
        ${input.reason},
        ${JSON.stringify(before)}::jsonb,
        ${JSON.stringify(after)}::jsonb,
        ${now.toISOString()}::timestamptz
      )
    `);
  });

  const all = await listFeatureFlags(deps.db);
  const updated = all.find((f) => f.key === input.key);
  if (!updated) throw new RolloutError(`Feature flag "${input.key}" was not found.`, 404);
  return updated;
}

export async function undoFeatureFlagChange(
  admin: AdminUser,
  auditId: string,
  reason: string,
  deps: { db: AppDb; now?: () => Date }
): Promise<FeatureFlagRecord> {
  if (!(await featureFlagTablesExist(deps.db))) {
    throw new RolloutError(ROLLOUTS_MISSING, 503, 'ROLLOUTS_MISSING');
  }
  const now = deps.now?.() ?? new Date();
  let targetKey = '';

  await deps.db.transaction(async (tx) => {
    const db = tx as unknown as AppDb;
    const [auditRow] = (await db.execute(sql`
      SELECT id::text AS id, flag_key, admin_email, action, reason, before_state, after_state, undone_at, undone_by_email, created_at
      FROM public.feature_flag_audit
      WHERE id = ${auditId}::uuid
      FOR UPDATE
    `)) as unknown as RawAuditRow[];
    if (!auditRow) {
      throw new RolloutError('Audit entry not found.', 404);
    }
    if (auditRow.action !== 'update') {
      throw new RolloutError('Only update entries can be undone.', 400);
    }
    if (auditRow.undone_at) {
      throw new RolloutError('That change was already undone.', 409);
    }

    targetKey = auditRow.flag_key;
    const [current] = (await db.execute(sql`
      SELECT *
      FROM public.feature_flags
      WHERE key = ${targetKey}
      FOR UPDATE
    `)) as unknown as RawFlagRow[];
    if (!current) {
      throw new RolloutError(`Feature flag "${targetKey}" was not found.`, 404);
    }

    const newerRows = (await db.execute(sql`
      SELECT id::text AS id
      FROM public.feature_flag_audit
      WHERE flag_key = ${targetKey}
        AND action = 'update'
        AND undone_at IS NULL
        AND created_at > ${toIso(auditRow.created_at)}::timestamptz
      LIMIT 1
    `)) as unknown as { id: string }[];
    if (newerRows.length > 0) {
      throw new RolloutError(
        'A newer change to this flag is still active. Undo that one first.',
        409
      );
    }

    const beforeUndo: FeatureFlagSnapshot = {
      ...readerState(current),
      enabled: Boolean(current.enabled),
      rolloutPct: Number(current.rollout_pct),
      allowUserIds: parseUuidArray(current.allow_user_ids),
      denyUserIds: parseUuidArray(current.deny_user_ids),
    };
    const previous = parseSnapshot(auditRow.before_state);
    const restored = { ...readerState(current), ...previous };

    await db.execute(sql`
      UPDATE public.feature_flags
      SET enabled = ${restored.enabled},
          rollout_pct = ${restored.rolloutPct},
          allow_user_ids = ${uuidArraySql(restored.allowUserIds)},
          deny_user_ids = ${uuidArraySql(restored.denyUserIds)},
          ${readerAssignment(previous.readerConfig)}
          updated_at = ${now.toISOString()}::timestamptz,
          updated_by_email = ${admin.email}
      WHERE key = ${targetKey}
    `);

    await db.execute(sql`
      UPDATE public.feature_flag_audit
      SET undone_at = ${now.toISOString()}::timestamptz,
          undone_by_email = ${admin.email}
      WHERE id = ${auditId}::uuid
    `);

    await db.execute(sql`
      INSERT INTO public.feature_flag_audit (
        id, flag_key, admin_user_id, admin_email, action, reason, before_state, after_state, created_at
      ) VALUES (
        ${crypto.randomUUID()}::uuid,
        ${targetKey},
        ${admin.id}::uuid,
        ${admin.email},
        'undo',
        ${reason},
        ${JSON.stringify(beforeUndo)}::jsonb,
        ${JSON.stringify(restored)}::jsonb,
        ${now.toISOString()}::timestamptz
      )
    `);
  });

  const all = await listFeatureFlags(deps.db);
  const flag = all.find((f) => f.key === targetKey);
  if (!flag) throw new RolloutError(`Feature flag "${targetKey}" was not found.`, 404);
  return flag;
}
