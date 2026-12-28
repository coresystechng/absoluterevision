export const deadlineReminderType = "assignment.deadline-reminder"
export const deadlineReminderTitle = "Deadline approaching"
export const overdueType = "assignment.overdue"

const offsets = new Map([
  [10080, "7 days"], [5040, "3 days and 12 hours"], [1440, "24 hours"],
  [720, "12 hours"], [360, "6 hours"], [180, "3 hours"], [90, "90 minutes"],
  [60, "1 hour"], [30, "30 minutes"], [10, "10 minutes"], [5, "5 minutes"],
])

export function deadlineReminderBody(minutes: number | null) {
  const duration = minutes === null ? undefined : offsets.get(minutes)
  return duration ? `An assignment is due in about ${duration}.` : "An assignment deadline is approaching."
}

const deadlineAt = "(a.due_date + COALESCE(a.due_time, TIME '23:59')) AT TIME ZONE 'Africa/Lagos'"

export const nextDeadlineReminderAt = `(
  SELECT extract(epoch FROM min(checkpoint.at))::DOUBLE PRECISION * 1000
  FROM public.assignments a
  CROSS JOIN (VALUES (0), ${[...offsets.keys()].map(minutes => `(${minutes})`).join(", ")}) offsets(minutes)
  CROSS JOIN LATERAL (SELECT (${deadlineAt}) - make_interval(mins => offsets.minutes) AS at) checkpoint
  WHERE a.status IN ('not-started', 'ongoing')
    AND a.due_date BETWEEN (statement_timestamp() AT TIME ZONE 'Africa/Lagos')::DATE
      AND (statement_timestamp() AT TIME ZONE 'Africa/Lagos')::DATE + 8
    AND checkpoint.at > statement_timestamp() AND checkpoint.at >= a.deadline_reminders_since
    AND EXISTS (
      SELECT 1 FROM public.team_memberships m WHERE m.team_id = a.team_id
        AND (m.user_id = $1 OR (offsets.minutes = 0 AND m.user_id = a.assignee_user_id))
    )
)`

export const deadlineReminderAllowed = `(n.type <> '${deadlineReminderType}' OR (
  n.deadline_reminder_expires_at > clock_timestamp() AND EXISTS (
    SELECT 1 FROM public.assignments a WHERE a.id = n.source_assignment_id
      AND a.status IN ('not-started', 'ongoing')
      AND a.deadline_reminders_since = n.deadline_reminder_epoch
      AND a.team_id = n.source_assignment_team_id
  )
)) AND (n.type <> '${overdueType}' OR EXISTS (
  SELECT 1 FROM public.assignments a WHERE a.id = n.source_assignment_id
    AND a.status IN ('not-started', 'ongoing')
    AND a.team_id = n.source_assignment_team_id
    AND a.deadline_reminders_since = n.deadline_reminder_epoch
    AND ${deadlineAt} <= clock_timestamp()
))`

export const deadlineReminderSchema = `
  ALTER TABLE public.assignments ADD COLUMN IF NOT EXISTS deadline_reminders_since TIMESTAMPTZ
    NOT NULL DEFAULT statement_timestamp();
  CREATE INDEX IF NOT EXISTS assignments_open_deadline_idx ON public.assignments (due_date)
    WHERE status IN ('not-started', 'ongoing') AND due_date IS NOT NULL;
  ALTER TABLE notifbox_private.notifications
    ADD COLUMN IF NOT EXISTS deadline_reminder_minutes INTEGER,
    ADD COLUMN IF NOT EXISTS deadline_reminder_epoch TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS deadline_reminder_expires_at TIMESTAMPTZ;
  EXECUTE $deadline_epoch_ddl$
    CREATE OR REPLACE FUNCTION notifbox_private.reset_deadline_reminder_epoch()
    RETURNS TRIGGER LANGUAGE plpgsql SET search_path = '' AS $function$
    BEGIN
      NEW.deadline_reminders_since := clock_timestamp();
      RETURN NEW;
    END $function$
  $deadline_epoch_ddl$;
  CREATE OR REPLACE TRIGGER notifbox_reset_deadline_reminder_epoch
    BEFORE UPDATE OF due_date, due_time, status, team_id ON public.assignments
    FOR EACH ROW WHEN (
      (OLD.due_date, OLD.due_time, OLD.team_id) IS DISTINCT FROM (NEW.due_date, NEW.due_time, NEW.team_id)
      OR (OLD.status IN ('not-started', 'ongoing')) IS DISTINCT FROM (NEW.status IN ('not-started', 'ongoing'))
    )
    EXECUTE FUNCTION notifbox_private.reset_deadline_reminder_epoch();
  EXECUTE $deadline_publish_ddl$
    CREATE OR REPLACE FUNCTION notifbox_private.publish_deadline_reminders(p_owner TEXT, p_at TIMESTAMPTZ)
    RETURNS INTEGER LANGUAGE plpgsql SET search_path = '' AS $function$
    DECLARE
      v_assignment RECORD;
      v_count INTEGER := 0;
      v_workspace TEXT := 'intake/' || p_owner;
    BEGIN
      -- Expire old jobs for devices tied to a previous origin or push key.
      DELETE FROM notifbox_private.push_deliveries d USING notifbox_private.notifications n
      WHERE d.workspace_id = v_workspace AND n.workspace_id = d.workspace_id AND n.id = d.notification_id
        AND n.type = '${deadlineReminderType}' AND n.deadline_reminder_expires_at < p_at - INTERVAL '1 day';

      -- Each tick considers the most recent checkpoint for a deadline.
      FOR v_assignment IN
        SELECT a.id, a.team_id, a.deadline_reminders_since, latest.minutes, latest.body,
          event.key, LEAST(deadline.at, latest.at + INTERVAL '2 minutes') AS expires_at
        FROM public.assignments a
        JOIN public.team_memberships m ON m.team_id = a.team_id AND m.user_id = p_owner
        CROSS JOIN LATERAL (SELECT ${deadlineAt} AS at) deadline
        CROSS JOIN LATERAL (
          SELECT offsets.minutes, offsets.body, deadline.at - make_interval(mins => offsets.minutes) AS at
          FROM (VALUES ${[...offsets.keys()].map(minutes => `(${minutes}, '${deadlineReminderBody(minutes)}')`).join(", ")}) offsets(minutes, body)
          WHERE deadline.at - make_interval(mins => offsets.minutes) <= p_at
          ORDER BY offsets.minutes LIMIT 1
        ) latest
        CROSS JOIN LATERAL (
          SELECT '${deadlineReminderType}:' || a.id || ':' || extract(epoch FROM deadline.at)::BIGINT || '-' || latest.minutes AS key
        ) event
        WHERE a.status IN ('not-started', 'ongoing')
          AND a.due_date BETWEEN (p_at AT TIME ZONE 'Africa/Lagos')::DATE
            AND (p_at AT TIME ZONE 'Africa/Lagos')::DATE + 7
          AND deadline.at > p_at
          AND latest.at >= a.deadline_reminders_since
          AND latest.at + INTERVAL '2 minutes' > p_at
          AND NOT EXISTS (
            SELECT 1 FROM notifbox_private.notifications n WHERE n.workspace_id = v_workspace AND n.event_key = event.key
          )
        ORDER BY latest.at, a.id
        LIMIT 100 FOR UPDATE OF a SKIP LOCKED
      LOOP
        PERFORM notifbox_private.publish_notification(
          v_workspace, v_assignment.key, '${deadlineReminderType}', '${deadlineReminderTitle}', v_assignment.body, ARRAY[p_owner]
        );
        UPDATE notifbox_private.notifications
        SET source_assignment_id = v_assignment.id, source_assignment_team_id = v_assignment.team_id,
          deadline_reminder_minutes = v_assignment.minutes, deadline_reminder_epoch = v_assignment.deadline_reminders_since,
          deadline_reminder_expires_at = v_assignment.expires_at
        WHERE workspace_id = v_workspace AND event_key = v_assignment.key AND source_assignment_id IS NULL;
        IF FOUND THEN
          v_count := v_count + 1;
        END IF;
      END LOOP;
      -- Overdue notices stay in the inbox and catch up if a scheduled tick was missed.
      FOR v_assignment IN
        SELECT a.id, a.team_id, a.deadline_reminders_since, m.user_id AS recipient, event.key
        FROM public.assignments a
        JOIN public.team_memberships m ON m.team_id = a.team_id AND m.user_id IN (p_owner, a.assignee_user_id)
        CROSS JOIN LATERAL (
          SELECT '${overdueType}:' || a.id || ':' || extract(epoch FROM ${deadlineAt})::BIGINT AS key
        ) event
        WHERE a.status IN ('not-started', 'ongoing')
          AND a.due_date <= (p_at AT TIME ZONE 'Africa/Lagos')::DATE
          AND ${deadlineAt} <= p_at
          AND NOT EXISTS (
            SELECT 1 FROM notifbox_private.notifications n
            WHERE n.workspace_id = 'intake/' || m.user_id AND n.event_key = event.key
          )
        ORDER BY a.due_date, a.id, m.user_id
        LIMIT (100 - v_count) FOR UPDATE OF a SKIP LOCKED
      LOOP
        PERFORM notifbox_private.publish_notification(
          'intake/' || v_assignment.recipient, v_assignment.key, '${overdueType}',
          'Assignment overdue', 'This assignment has passed its deadline.', ARRAY[v_assignment.recipient]
        );
        UPDATE notifbox_private.notifications
        SET source_assignment_id = v_assignment.id, source_assignment_team_id = v_assignment.team_id,
            deadline_reminder_epoch = v_assignment.deadline_reminders_since
        WHERE workspace_id = 'intake/' || v_assignment.recipient AND event_key = v_assignment.key
          AND source_assignment_id IS NULL;
        IF FOUND THEN
          v_count := v_count + 1;
        END IF;
      END LOOP;
      RETURN v_count;
    END $function$
  $deadline_publish_ddl$;
`
