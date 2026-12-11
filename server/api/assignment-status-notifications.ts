export const assignmentStatusNotificationSchema = `
  ALTER TABLE notifbox_private.notifications
    ADD COLUMN IF NOT EXISTS source_assignment_id INTEGER,
    ADD COLUMN IF NOT EXISTS source_assignment_team_id INTEGER;
  CREATE TABLE IF NOT EXISTS notifbox_private.assignment_status_inbox (
    singleton BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton),
    owner_user_id TEXT NOT NULL CHECK (owner_user_id <> '')
  );
  EXECUTE $status_ddl$
    CREATE OR REPLACE FUNCTION notifbox_private.record_assignment_status_change()
    RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $function$
    DECLARE
      v_owner TEXT;
      v_previous_status TEXT;
      v_event_key TEXT;
    BEGIN
      -- Match the legacy schema migration so normalization creates no event.
      v_previous_status := CASE
        WHEN OLD.status IN ('completed', 'done') THEN 'completed'
        WHEN OLD.status = 'not-started' THEN 'not-started'
        ELSE 'ongoing'
      END;
      IF NEW.status = v_previous_status OR NEW.status NOT IN ('not-started', 'ongoing', 'completed') THEN
        RETURN NEW;
      END IF;

      SELECT config.owner_user_id INTO v_owner
      FROM notifbox_private.assignment_status_inbox config
      JOIN public.team_memberships m ON m.user_id = config.owner_user_id
      WHERE config.singleton AND m.team_id = NEW.team_id;
      IF NOT FOUND THEN
        RETURN NEW;
      END IF;

      v_event_key := 'assignment.status-changed:' || NEW.id::TEXT || ':' || gen_random_uuid()::TEXT;
      PERFORM notifbox_private.publish_notification(
        'intake/' || v_owner, v_event_key, 'assignment.status-changed', 'Assignment status changed',
        CASE NEW.status WHEN 'completed' THEN 'Completed'
          WHEN 'ongoing' THEN 'Ongoing' ELSE 'Not Started' END,
        ARRAY[v_owner]
      );
      UPDATE notifbox_private.notifications SET
        source_assignment_id = NEW.id, source_assignment_team_id = NEW.team_id
      WHERE workspace_id = 'intake/' || v_owner AND event_key = v_event_key;
      RETURN NEW;
    END $function$
  $status_ddl$;
  CREATE OR REPLACE TRIGGER notifbox_assignment_status_changed
    AFTER UPDATE OF status ON public.assignments
    FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status)
    EXECUTE FUNCTION notifbox_private.record_assignment_status_change();
`

export const visibleAssignmentNotification = `(n.source_assignment_id IS NULL OR EXISTS (
  SELECT 1 FROM public.assignments a
  JOIN public.team_memberships m ON m.team_id = a.team_id
  WHERE a.id = n.source_assignment_id
    AND a.team_id = n.source_assignment_team_id
    AND m.user_id = rn.recipient_id
    AND n.workspace_id = 'intake/' || m.user_id
))`
