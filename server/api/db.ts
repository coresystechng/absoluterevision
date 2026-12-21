import { neon } from "@neondatabase/serverless"

import { assignmentEmailSchema } from "./assignment-email-schema.js"
import { assignmentFileOutboxSchema, publishPendingAssignmentFileNotifications } from "./assignment-file-notifications.js"
import { migrateCollaborationSchema } from "./collaboration-schema.js"
import { migrateLegacySchema } from "./legacy-schema.js"
import { actorIsOwner } from "./permissions.js"

import type { AssignmentFileCategory } from "./files.js"

const databaseUrl = process.env.NEON_DATABASE_URL ?? process.env.VITE_NEON_DATABASE_URL

if (!databaseUrl) {
  console.warn("Missing NEON_DATABASE_URL. File API database calls will fail until it is configured.")
}

const sqlClient = databaseUrl ? neon(databaseUrl) : null

export function isFilesDatabaseConfigured() {
  return Boolean(databaseUrl)
}

function getSqlClient() {
  if (!sqlClient) {
    throw new Error("Missing NEON_DATABASE_URL")
  }

  return sqlClient
}

export async function query<T>(queryWithPlaceholders: string, params: readonly unknown[] = []) {
  const rows = await getSqlClient().query(queryWithPlaceholders, [...params])
  return rows as T[]
}

let initPromise: Promise<void> | null = null

export function initFilesDb() {
  initPromise ??= (async () => {
    await migrateLegacySchema(query)
    await query(`
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL,
        display_name TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `)

    await query(`
      CREATE TABLE IF NOT EXISTS teams (
        id SERIAL PRIMARY KEY,
        name TEXT NOT NULL,
        admin_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `)

    await query(`
      CREATE TABLE IF NOT EXISTS team_memberships (
        id SERIAL PRIMARY KEY,
        team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        role TEXT NOT NULL DEFAULT 'member',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (team_id, user_id)
      )
    `)

    await query(`
      CREATE TABLE IF NOT EXISTS assignments (
        id SERIAL PRIMARY KEY,
        tracking_code TEXT NOT NULL DEFAULT (
          'AR-' || UPPER(SUBSTRING(REPLACE(gen_random_uuid()::text, '-', '') FROM 1 FOR 6)) || '-' ||
          UPPER(SUBSTRING(REPLACE(gen_random_uuid()::text, '-', '') FROM 1 FOR 6)) || '-' ||
          UPPER(SUBSTRING(REPLACE(gen_random_uuid()::text, '-', '') FROM 1 FOR 6)) || '-' ||
          UPPER(SUBSTRING(REPLACE(gen_random_uuid()::text, '-', '') FROM 1 FOR 6))
        ),
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        team_id INTEGER REFERENCES teams(id) ON DELETE CASCADE,
        assignee_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        title TEXT NOT NULL,
        category TEXT,
        priority TEXT NOT NULL DEFAULT 'medium',
        status TEXT NOT NULL DEFAULT 'not-started',
        progress_stage TEXT NOT NULL DEFAULT 'ai-draft',
        due_date DATE,
        due_time TIME,
        progress INTEGER NOT NULL DEFAULT 0,
        notes TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `)

    await query(`
      CREATE TABLE IF NOT EXISTS signup_invites (
        id BIGSERIAL PRIMARY KEY,
        token_hash TEXT NOT NULL UNIQUE,
        label TEXT,
        expires_at TIMESTAMPTZ,
        reserved_for_email TEXT,
        reservation_hash TEXT,
        reserved_until TIMESTAMPTZ,
        redeemed_at TIMESTAMPTZ,
        redeemed_by_email TEXT,
        revoked_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `)
    await query("ALTER TABLE signup_invites ADD COLUMN IF NOT EXISTS revoked_at TIMESTAMPTZ")
    await query("ALTER TABLE signup_invites ADD COLUMN IF NOT EXISTS team_id INTEGER REFERENCES teams(id) ON DELETE CASCADE")
    await query("ALTER TABLE signup_invites ADD COLUMN IF NOT EXISTS created_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL")
    await query("ALTER TABLE signup_invites ADD COLUMN IF NOT EXISTS invited_email TEXT")
    await query("CREATE INDEX IF NOT EXISTS signup_invites_available_idx ON signup_invites(token_hash, redeemed_at, revoked_at, expires_at)")

    await query(`
      CREATE TABLE IF NOT EXISTS assignment_activities (
        id SERIAL PRIMARY KEY,
        assignment_id INTEGER NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        actor_name TEXT NOT NULL,
        action TEXT NOT NULL DEFAULT 'updated',
        message TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `)

    await query(`
      CREATE TABLE IF NOT EXISTS dropbox_owner_connections (
        id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
        owner_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        refresh_token_ciphertext TEXT NOT NULL,
        refresh_token_iv TEXT NOT NULL,
        refresh_token_tag TEXT NOT NULL,
        scopes TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `)

    await query(`
      CREATE TABLE IF NOT EXISTS assignment_storage_folders (
        id SERIAL PRIMARY KEY,
        assignment_id INTEGER NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        provider TEXT NOT NULL DEFAULT 'dropbox',
        provider_folder_id TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (assignment_id, user_id, provider)
      )
    `)

    await query(`
      CREATE TABLE IF NOT EXISTS assignment_files (
        id SERIAL PRIMARY KEY,
        assignment_id INTEGER NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        provider TEXT NOT NULL DEFAULT 'dropbox',
        provider_file_id TEXT NOT NULL,
        provider_folder_id TEXT,
        name TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        size_bytes BIGINT NOT NULL DEFAULT 0,
        category TEXT NOT NULL DEFAULT 'other',
        web_view_link TEXT,
        web_content_link TEXT,
        status TEXT NOT NULL DEFAULT 'ready',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (provider, provider_file_id)
      )
    `)
    await query(assignmentFileOutboxSchema)
    await query(assignmentEmailSchema)

    await query("ALTER TABLE assignments ADD COLUMN IF NOT EXISTS due_time TIME")
    await query("ALTER TABLE assignments ADD COLUMN IF NOT EXISTS tracking_code TEXT")
    await query(`
      UPDATE assignments
      SET tracking_code =
        'AR-' || UPPER(SUBSTRING(REPLACE(gen_random_uuid()::text, '-', '') FROM 1 FOR 6)) || '-' ||
        UPPER(SUBSTRING(REPLACE(gen_random_uuid()::text, '-', '') FROM 1 FOR 6)) || '-' ||
        UPPER(SUBSTRING(REPLACE(gen_random_uuid()::text, '-', '') FROM 1 FOR 6)) || '-' ||
        UPPER(SUBSTRING(REPLACE(gen_random_uuid()::text, '-', '') FROM 1 FOR 6))
      WHERE tracking_code IS NULL OR BTRIM(tracking_code) = ''
    `)
    await query(`
      ALTER TABLE assignments
      ALTER COLUMN tracking_code SET DEFAULT (
        'AR-' || UPPER(SUBSTRING(REPLACE(gen_random_uuid()::text, '-', '') FROM 1 FOR 6)) || '-' ||
        UPPER(SUBSTRING(REPLACE(gen_random_uuid()::text, '-', '') FROM 1 FOR 6)) || '-' ||
        UPPER(SUBSTRING(REPLACE(gen_random_uuid()::text, '-', '') FROM 1 FOR 6)) || '-' ||
        UPPER(SUBSTRING(REPLACE(gen_random_uuid()::text, '-', '') FROM 1 FOR 6))
      )
    `)
    await query("ALTER TABLE assignments ALTER COLUMN tracking_code SET NOT NULL")
    await query("CREATE UNIQUE INDEX IF NOT EXISTS assignments_tracking_code_uidx ON assignments(tracking_code)")
    await query("ALTER TABLE assignments ADD COLUMN IF NOT EXISTS progress_stage TEXT NOT NULL DEFAULT 'ai-draft'")
    await query("ALTER TABLE assignments ADD COLUMN IF NOT EXISTS team_id INTEGER REFERENCES teams(id) ON DELETE CASCADE")
    await query("ALTER TABLE assignments ADD COLUMN IF NOT EXISTS assignee_user_id TEXT REFERENCES users(id) ON DELETE SET NULL")
    await query("ALTER TABLE assignment_activities ADD COLUMN IF NOT EXISTS action TEXT NOT NULL DEFAULT 'updated'")
    await query(`
      INSERT INTO teams (name, admin_user_id)
      SELECT
        COALESCE(NULLIF(TRIM(display_name), ''), SPLIT_PART(email, '@', 1), 'My') || '''s Team',
        id
      FROM users
      WHERE NOT EXISTS (
        SELECT 1 FROM teams WHERE teams.admin_user_id = users.id
      )
      AND NOT EXISTS (SELECT 1 FROM team_memberships WHERE team_memberships.user_id = users.id)
    `)
    await query(`
      INSERT INTO team_memberships (team_id, user_id, role)
      SELECT id, admin_user_id, 'admin'
      FROM teams
      ON CONFLICT (team_id, user_id) DO NOTHING
    `)
    await query(`
      UPDATE assignments
      SET team_id = teams.id
      FROM teams
      WHERE assignments.team_id IS NULL
        AND assignments.user_id = teams.admin_user_id
    `)
    await query(`
      UPDATE assignments
      SET assignee_user_id = user_id
      WHERE assignee_user_id IS NULL
    `)
    await query(`
      INSERT INTO team_memberships (team_id, user_id, role)
      SELECT DISTINCT team_id, assignee_user_id, 'member'
      FROM assignments
      WHERE team_id IS NOT NULL
        AND assignee_user_id IS NOT NULL
      ON CONFLICT (team_id, user_id) DO NOTHING
    `)
    await query("CREATE INDEX IF NOT EXISTS team_memberships_user_id_idx ON team_memberships(user_id)")
    await query("CREATE INDEX IF NOT EXISTS team_memberships_team_id_idx ON team_memberships(team_id)")
    await query("CREATE INDEX IF NOT EXISTS assignments_team_id_idx ON assignments(team_id)")
    await query("CREATE INDEX IF NOT EXISTS assignments_assignee_user_id_idx ON assignments(assignee_user_id)")
    await query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      id TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`)
    await query(`CREATE TABLE IF NOT EXISTS assignment_workflow_migration_backup (
      migration_id TEXT NOT NULL,
      assignment_id INTEGER NOT NULL,
      category TEXT,
      status TEXT NOT NULL,
      progress_stage TEXT NOT NULL,
      progress INTEGER NOT NULL,
      updated_at TIMESTAMPTZ,
      PRIMARY KEY (migration_id, assignment_id)
    )`)
    await migrateCollaborationSchema(query)
  })().catch((error) => {
    initPromise = null
    throw error
  })

  return initPromise
}

export type OwnerConnectionRow = {
  owner_user_id: string
  refresh_token_ciphertext: string
  refresh_token_iv: string
  refresh_token_tag: string
  scopes: string | null
}

export type AssignmentRow = {
  id: number
  user_id: string
  team_id: number
  assignee_user_id: string
  current_user_role: "admin" | "member"
  title: string
  status: string
  category: string | null
  progress_stage: string | null
  progress: number
  review_state: string | null
  review_revision: number
  blocked: boolean
}

export type AssignmentFileRow = {
  id: number
  assignment_id: number
  user_id: string
  provider: "dropbox"
  provider_file_id: string
  provider_folder_id: string | null
  name: string
  mime_type: string
  size_bytes: string | number
  category: string
  web_view_link: string | null
  web_content_link: string | null
  status: string
  created_at: Date | string
  updated_at: Date | string
  assignee_user_id?: string | null
  current_user_role?: "admin" | "member"
  assignment_status?: string
  review_state?: string | null
  replaced_by_file_id?: number | null
  supersedes_file_id?: number | null
}

export async function getOwnerConnection() {
  await initFilesDb()
  const rows = await query<OwnerConnectionRow>(
    "SELECT * FROM dropbox_owner_connections WHERE id = 1 LIMIT 1",
  )
  return rows[0] ?? null
}

export async function saveOwnerConnection(input: {
  ownerUserId: string
  refreshTokenCiphertext: string
  refreshTokenIv: string
  refreshTokenTag: string
  scopes: string | null
}) {
  await initFilesDb()
  await query(
    `INSERT INTO dropbox_owner_connections
       (id, owner_user_id, refresh_token_ciphertext, refresh_token_iv, refresh_token_tag, scopes)
     VALUES (1, $1, $2, $3, $4, $5)
     ON CONFLICT (id) DO UPDATE
     SET owner_user_id = EXCLUDED.owner_user_id,
         refresh_token_ciphertext = EXCLUDED.refresh_token_ciphertext,
         refresh_token_iv = EXCLUDED.refresh_token_iv,
         refresh_token_tag = EXCLUDED.refresh_token_tag,
         scopes = EXCLUDED.scopes,
         updated_at = NOW()`,
    [
      input.ownerUserId,
      input.refreshTokenCiphertext,
      input.refreshTokenIv,
      input.refreshTokenTag,
      input.scopes,
    ],
  )
}

export async function getAccessibleAssignment(userId: string, assignmentId: number) {
  await initFilesDb()
  const rows = await query<AssignmentRow>(
    `SELECT
       a.id,
       a.user_id,
       a.team_id,
       a.assignee_user_id,
       COALESCE(tm.role, CASE WHEN $3::boolean THEN 'admin' ELSE NULL END) AS current_user_role,
       a.title,
       a.status,
       a.category,
       a.progress_stage,
       a.progress,
       a.review_state,
       a.review_revision,
       a.blocked
     FROM assignments a
     LEFT JOIN team_memberships tm
       ON tm.team_id = a.team_id
      AND tm.user_id = $1
     WHERE a.id = $2
       AND (tm.user_id IS NOT NULL OR $3::boolean)
     LIMIT 1`,
    [userId, assignmentId, actorIsOwner(userId)],
  )
  return rows[0] ?? null
}

export async function getAssignmentFolder(userId: string, assignmentId: number) {
  await initFilesDb()
  const rows = await query<{ provider_folder_id: string }>(
    `SELECT provider_folder_id
     FROM assignment_storage_folders
     WHERE user_id = $1
       AND assignment_id = $2
       AND provider = 'dropbox'
     LIMIT 1`,
    [userId, assignmentId],
  )
  return rows[0]?.provider_folder_id ?? null
}

export async function saveAssignmentFolder(
  userId: string,
  assignmentId: number,
  providerFolderId: string,
) {
  await initFilesDb()
  await query(
    `INSERT INTO assignment_storage_folders
       (assignment_id, user_id, provider, provider_folder_id)
     VALUES ($1, $2, 'dropbox', $3)
     ON CONFLICT (assignment_id, user_id, provider) DO UPDATE
     SET provider_folder_id = EXCLUDED.provider_folder_id,
         updated_at = NOW()`,
    [assignmentId, userId, providerFolderId],
  )
}

export async function listAssignmentFiles(userId: string, assignmentId: number) {
  await initFilesDb()
  const assignment = await getAccessibleAssignment(userId, assignmentId)
  if (!assignment) {
    return []
  }
  if (assignment.current_user_role !== "admin" && assignment.assignee_user_id !== userId && !actorIsOwner(userId)) {
    return []
  }

  return query<AssignmentFileRow>(
    `SELECT *
     FROM assignment_files
     WHERE assignment_id = $1
       AND provider = 'dropbox'
       AND status <> 'deleted'
       AND replaced_by_file_id IS NULL
     ORDER BY created_at DESC, id DESC`,
    [assignmentId],
  )
}

export async function getAssignmentFile(userId: string, fileId: number) {
  await initFilesDb()
  const rows = await query<AssignmentFileRow>(
     `SELECT
       f.*,
       a.assignee_user_id,
       a.status AS assignment_status,
       a.review_state,
       COALESCE(tm.role, CASE WHEN $3::boolean THEN 'admin' ELSE NULL END) AS current_user_role
     FROM assignment_files f
     JOIN assignments a
       ON a.id = f.assignment_id
     LEFT JOIN team_memberships tm
       ON tm.team_id = a.team_id
      AND tm.user_id = $1
     WHERE f.id = $2
       AND f.provider = 'dropbox'
       AND (tm.user_id IS NOT NULL OR $3::boolean)
     LIMIT 1`,
    [userId, fileId, actorIsOwner(userId)],
  )
  return rows[0] ?? null
}

export async function saveAssignmentFile(input: {
  assignmentId: number
  userId: string
  providerFileId: string
  providerFolderId: string | null
  name: string
  mimeType: string
  sizeBytes: number
  category: AssignmentFileCategory
  webViewLink: string | null
  webContentLink: string | null
}) {
  await initFilesDb()
  const ownerUserId = process.env.DROPBOX_OWNER_USER_ID?.trim() || null
  const persist = () => query<AssignmentFileRow>(
    `WITH saved AS (INSERT INTO assignment_files
       (
         assignment_id,
         user_id,
         provider,
         provider_file_id,
         provider_folder_id,
         name,
         mime_type,
         size_bytes,
         category,
         web_view_link,
         web_content_link,
         status
       )
     VALUES ($1, $2, 'dropbox', $3, $4, $5, $6, $7, $8, $9, $10, 'ready')
     ON CONFLICT (provider, provider_file_id) DO UPDATE
     SET assignment_id = EXCLUDED.assignment_id,
         user_id = EXCLUDED.user_id,
         provider_folder_id = EXCLUDED.provider_folder_id,
         name = EXCLUDED.name,
         mime_type = EXCLUDED.mime_type,
         size_bytes = EXCLUDED.size_bytes,
         category = EXCLUDED.category,
         web_view_link = EXCLUDED.web_view_link,
         web_content_link = EXCLUDED.web_content_link,
         status = 'ready',
         updated_at = NOW()
     RETURNING *), queued AS (
       INSERT INTO assignment_file_private.notification_outbox (file_id, assignment_id, team_id, owner_user_id)
       SELECT saved.id, a.id, a.team_id, m.user_id
       FROM saved
       JOIN public.assignments a ON a.id = saved.assignment_id
       JOIN public.team_memberships m ON m.team_id = a.team_id AND m.user_id = $11
       ON CONFLICT (file_id, assignment_id) DO NOTHING
     ), queued_email AS (
       INSERT INTO assignment_email_private.deliveries
         (event_key, assignment_id, team_id, file_id, actor_user_id, recipient_user_id, kind)
       SELECT 'assignment.brief:' || a.id || ':' || saved.id, a.id, a.team_id, saved.id,
         saved.user_id, a.assignee_user_id, 'brief'
       FROM saved
       JOIN public.assignments a ON a.id = saved.assignment_id
       JOIN public.team_memberships actor ON actor.team_id = a.team_id AND actor.user_id = saved.user_id AND actor.role = 'admin'
       JOIN public.team_memberships recipient ON recipient.team_id = a.team_id AND recipient.user_id = a.assignee_user_id
       WHERE saved.category = 'brief' AND saved.user_id <> a.assignee_user_id
       ON CONFLICT (event_key, recipient_user_id) DO NOTHING
     ) SELECT * FROM saved`,
    [
      input.assignmentId,
      input.userId,
      input.providerFileId,
      input.providerFolderId,
      input.name,
      input.mimeType,
      input.sizeBytes,
      input.category,
      input.webViewLink,
      input.webContentLink,
      ownerUserId,
    ],
  )
  const rows = await persist().catch((error: unknown) => {
    const code = error instanceof Error && "code" in error ? error.code : undefined
    // Retry metadata using the same Dropbox ID. A dropped database response can
    // otherwise leave the caller unsure whether the upload was already saved.
    if (typeof code === "string" && !/^(08|40|57P0[123])/.test(code)) throw error
    return persist()
  })
  if (rows[0]) {
    const previous = await query<{ id: number }>(
      `UPDATE assignment_files
       SET replaced_by_file_id = $1, updated_at = NOW()
       WHERE assignment_id = $2
         AND user_id = $3
         AND category = $4
         AND name = $5
         AND id <> $1
         AND status = 'ready'
         AND replaced_by_file_id IS NULL
       RETURNING id`,
      [rows[0].id, input.assignmentId, input.userId, input.category, input.name],
    )
    if (previous[0]) {
      await query(
        `UPDATE assignment_files SET supersedes_file_id = $2, updated_at = NOW() WHERE id = $1`,
        [rows[0].id, previous[0].id],
      )
    }
  }
  if (ownerUserId && rows[0]) {
    try {
      await publishPendingAssignmentFileNotifications(input.assignmentId, 2)
      const { drainNotificationPush } = await import("./notification-push.js")
      await drainNotificationPush({ assignmentId: input.assignmentId }, 2)
    } catch {
      console.error("assignment_file_notification_delivery_failed")
    }
  }
  return rows[0]
}

export async function markAssignmentFileDeleted(userId: string, fileId: number) {
  await initFilesDb()
  await query(
    `UPDATE assignment_files f
     SET status = 'deleted',
         updated_at = NOW()
     FROM assignments a
     LEFT JOIN team_memberships tm
       ON tm.team_id = a.team_id
      AND tm.user_id = $1
     WHERE f.assignment_id = a.id
       AND f.id = $2
       AND f.provider = 'dropbox'
       AND (tm.role = 'admin' OR f.user_id = $1 OR $3::boolean)`,
    [userId, fileId, actorIsOwner(userId)],
  )
}

export async function addAssignmentActivity(input: {
  assignmentId: number
  userId: string
  actorName: string
  message: string
}) {
  await initFilesDb()
  await query(
    `INSERT INTO assignment_activities
       (assignment_id, user_id, actor_name, action, message)
     VALUES ($1, $2, $3, 'updated', $4)`,
    [input.assignmentId, input.userId, input.actorName, input.message],
  )
}
