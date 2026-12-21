export const assignmentEmailSchema = `DO $assignment_email$ BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('absoluterevision:assignment-email'));
  CREATE SCHEMA IF NOT EXISTS assignment_email_private;
  REVOKE ALL ON SCHEMA assignment_email_private FROM PUBLIC;
  CREATE TABLE IF NOT EXISTS assignment_email_private.deliveries (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    event_key TEXT NOT NULL,
    assignment_id INTEGER NOT NULL REFERENCES public.assignments(id) ON DELETE CASCADE,
    team_id INTEGER NOT NULL,
    file_id INTEGER,
    actor_user_id TEXT NOT NULL,
    recipient_user_id TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('assigned', 'reassigned', 'updated', 'completed', 'reopened', 'brief', 'review-submitted', 'revision-requested', 'blocked', 'extension-requested', 'extension-approved', 'extension-rejected')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    due_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    lease_token UUID,
    attempts INTEGER NOT NULL DEFAULT 0,
    outcome TEXT CHECK (outcome IN ('sent', 'skipped', 'failed')),
    UNIQUE (event_key, recipient_user_id)
  );
  ALTER TABLE assignment_email_private.deliveries DROP CONSTRAINT IF EXISTS deliveries_kind_check;
  ALTER TABLE assignment_email_private.deliveries
    ADD CONSTRAINT deliveries_kind_check
    CHECK (kind IN ('assigned', 'reassigned', 'updated', 'completed', 'reopened', 'brief', 'review-submitted', 'revision-requested', 'blocked', 'extension-requested', 'extension-approved', 'extension-rejected'));
  REVOKE ALL ON assignment_email_private.deliveries FROM PUBLIC;
  CREATE INDEX IF NOT EXISTS assignment_email_due_idx
    ON assignment_email_private.deliveries (due_at, created_at) WHERE outcome IS NULL;
END $assignment_email$`
