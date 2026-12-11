import { initFilesDb, query } from "./db.js"

export const assignmentFileOutboxSchema = `DO $outbox$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('absoluterevision:assignment-file-outbox'));
  CREATE SCHEMA IF NOT EXISTS assignment_file_private;
  REVOKE ALL ON SCHEMA assignment_file_private FROM PUBLIC;
  CREATE TABLE IF NOT EXISTS assignment_file_private.notification_outbox (
    file_id INTEGER NOT NULL REFERENCES public.assignment_files(id) ON DELETE CASCADE,
    assignment_id INTEGER NOT NULL REFERENCES public.assignments(id) ON DELETE CASCADE,
    team_id INTEGER NOT NULL REFERENCES public.teams(id) ON DELETE CASCADE,
    owner_user_id TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (file_id, assignment_id)
  );
  REVOKE ALL ON assignment_file_private.notification_outbox FROM PUBLIC;
END $outbox$`

export const assignmentFileNotificationSchema = `
  EXECUTE $file_ddl$
    CREATE OR REPLACE FUNCTION notifbox_private.record_assignment_file_upload(
      p_file_id INTEGER, p_assignment_id INTEGER
    ) RETURNS VOID LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $function$
    DECLARE
      v_owner TEXT;
      v_team_id INTEGER;
      v_title TEXT;
      v_filename TEXT;
      v_event_key TEXT;
    BEGIN
      SELECT config.owner_user_id, a.team_id, a.title, f.name
      INTO v_owner, v_team_id, v_title, v_filename
      FROM public.assignment_files f
      JOIN public.assignments a ON a.id = f.assignment_id
      JOIN public.team_memberships m ON m.team_id = a.team_id
      JOIN notifbox_private.assignment_status_inbox config ON config.owner_user_id = m.user_id
      WHERE config.singleton AND f.id = p_file_id AND a.id = p_assignment_id
        AND f.provider = 'dropbox' AND f.status = 'ready';
      IF NOT FOUND THEN
        RETURN;
      END IF;

      v_event_key := 'assignment.file-uploaded:' || p_assignment_id::TEXT || ':' || p_file_id::TEXT;
      PERFORM notifbox_private.publish_notification(
        'intake/' || v_owner, v_event_key, 'assignment.file-uploaded',
        COALESCE(NULLIF(v_title, ''), 'Assignment file uploaded'),
        'File uploaded: ' || v_filename, ARRAY[v_owner]
      );
      UPDATE notifbox_private.notifications SET
        source_assignment_id = p_assignment_id, source_assignment_team_id = v_team_id
      WHERE workspace_id = 'intake/' || v_owner AND event_key = v_event_key
        AND source_assignment_id IS NULL;
    END $function$
  $file_ddl$;
`

export async function publishPendingAssignmentFileNotifications(assignmentId?: number, limit = 25) {
  const ownerUserId = process.env.DROPBOX_OWNER_USER_ID?.trim()
  if (!ownerUserId) return 0
  await initFilesDb()
  const { initNotifboxDb } = await import("./notifications.js")
  await initNotifboxDb()
  const rows = await query<{ file_id: number }>(`WITH candidates AS MATERIALIZED (
    SELECT q.file_id, q.assignment_id,
      q.owner_user_id = $1 AND EXISTS (
        SELECT 1 FROM public.assignments a
        WHERE a.id = q.assignment_id AND a.team_id = q.team_id
      ) AS publishable
    FROM assignment_file_private.notification_outbox q
    WHERE ($2::integer IS NULL OR q.assignment_id = $2)
    ORDER BY q.created_at, q.file_id
    LIMIT $3 FOR UPDATE OF q SKIP LOCKED
  ), published AS MATERIALIZED (
    SELECT c.file_id, c.assignment_id,
      CASE WHEN c.publishable THEN notifbox_private.record_assignment_file_upload(c.file_id, c.assignment_id) END AS result
    FROM candidates c
  ) DELETE FROM assignment_file_private.notification_outbox q
    USING published p WHERE q.file_id = p.file_id AND q.assignment_id = p.assignment_id
    RETURNING q.file_id`, [ownerUserId, assignmentId ?? null, limit])
  return rows.length
}
