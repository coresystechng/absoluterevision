type SchemaQuery = (statement: string, params?: readonly unknown[]) => Promise<unknown>

export const collaborationMigrationId = "20261221_roles_permissions_collaboration_v1"

export async function migrateCollaborationSchema(query: SchemaQuery) {
  await query("ALTER TABLE assignments ADD COLUMN IF NOT EXISTS review_state TEXT")
  await query("ALTER TABLE assignments ADD COLUMN IF NOT EXISTS review_revision INTEGER NOT NULL DEFAULT 0")
  await query("ALTER TABLE assignments ADD COLUMN IF NOT EXISTS review_submitted_at TIMESTAMPTZ")
  await query("ALTER TABLE assignments ADD COLUMN IF NOT EXISTS review_submitted_by TEXT")
  await query("ALTER TABLE assignments ADD COLUMN IF NOT EXISTS blocked BOOLEAN NOT NULL DEFAULT FALSE")
  await query("ALTER TABLE assignments ADD COLUMN IF NOT EXISTS blocked_reason TEXT")
  await query("ALTER TABLE assignments ADD COLUMN IF NOT EXISTS blocked_message TEXT")
  await query("ALTER TABLE assignments ADD COLUMN IF NOT EXISTS blocked_at TIMESTAMPTZ")
  await query("ALTER TABLE assignments ADD COLUMN IF NOT EXISTS blocked_by TEXT")
  await query("ALTER TABLE assignment_files ADD COLUMN IF NOT EXISTS replaced_by_file_id INTEGER")
  await query("ALTER TABLE assignment_files ADD COLUMN IF NOT EXISTS supersedes_file_id INTEGER")

  await query(`
    CREATE TABLE IF NOT EXISTS assignment_comments (
      id SERIAL PRIMARY KEY,
      assignment_id INTEGER NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      parent_id INTEGER REFERENCES assignment_comments(id) ON DELETE CASCADE,
      body TEXT NOT NULL,
      mentions TEXT[] NOT NULL DEFAULT '{}'::TEXT[],
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `)
  await query(`
    CREATE TABLE IF NOT EXISTS assignment_admin_notes (
      id SERIAL PRIMARY KEY,
      assignment_id INTEGER NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      body TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `)
  await query(`
    CREATE TABLE IF NOT EXISTS assignment_extension_requests (
      id SERIAL PRIMARY KEY,
      assignment_id INTEGER NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
      requested_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      requested_due_date DATE NOT NULL,
      requested_due_time TIME,
      reason TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      decided_by TEXT,
      decision_note TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      decided_at TIMESTAMPTZ
    )
  `)
  await query(`
    CREATE TABLE IF NOT EXISTS assignment_progress_events (
      id SERIAL PRIMARY KEY,
      assignment_id INTEGER NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
      actor_user_id TEXT NOT NULL,
      previous_stage TEXT,
      next_stage TEXT,
      previous_progress INTEGER,
      next_progress INTEGER,
      previous_status TEXT,
      next_status TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `)
  await query(`
    CREATE TABLE IF NOT EXISTS assignment_upload_sessions (
      session_id TEXT PRIMARY KEY,
      assignment_id INTEGER NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL,
      category TEXT NOT NULL,
      file_name TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `)
  await query("CREATE INDEX IF NOT EXISTS assignment_comments_assignment_id_idx ON assignment_comments(assignment_id, created_at)")
  await query("CREATE INDEX IF NOT EXISTS assignment_extension_requests_assignment_id_idx ON assignment_extension_requests(assignment_id, status)")
  await query("CREATE UNIQUE INDEX IF NOT EXISTS assignment_extension_pending_uidx ON assignment_extension_requests(assignment_id) WHERE status = 'pending'")
  await query(`
    INSERT INTO schema_migrations (id)
    VALUES ($1)
    ON CONFLICT (id) DO NOTHING
  `, [collaborationMigrationId])

  const browserUrl = process.env.VITE_NEON_BROWSER_URL
  if (browserUrl) {
    try {
      const role = decodeURIComponent(new URL(browserUrl).username)
      if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(role)) {
        await query(`DO $revoke$ BEGIN
          IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${role}') THEN
            REVOKE ALL ON assignment_comments, assignment_admin_notes, assignment_extension_requests,
              assignment_progress_events, assignment_upload_sessions FROM PUBLIC, "${role}";
          END IF;
        END $revoke$`)
      }
    } catch {
      // Browser-role lockdown is best-effort when the URL is unavailable in tests.
    }
  }
}
