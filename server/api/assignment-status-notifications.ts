import { workflowLabelMap } from "../../shared/assignment-workflows.js"

export const assignmentHandoffType = "assignment.handoff"
export const assignmentHandoffTitle = "New task assigned"
export const assignmentHandoffBody = "You have been assigned a new task."

const stageLabels = workflowLabelMap()
const legacyStageLabels = {
  "ai-draft": "AI Draft",
  humaned: "Humaned",
  "grammar-check": "Grammar Check",
  "ai-plagiarism-check": "AI Plagiarism Check",
  "plagiarism-check": "Plagiarism Check",
  "text-format": "Text Format",
  review: "Review",
  "final-review": "Final Review",
  concept: "Concept",
  drafts: "Drafts",
  "main-design": "Main Design",
  feedback: "Feedback",
  "clean-up": "Clean Up",
}

export function authorizeAssignmentNotifications(actor: "$1" | "$3") {
  return `set_config('absoluterevision.assignment_mutation', 'on', TRUE) = 'on'
    AND set_config('absoluterevision.assignment_actor', ${actor}, TRUE) = ${actor}`
}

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
      v_actor TEXT := nullif(current_setting('absoluterevision.assignment_actor', TRUE), '');
      v_email_kind TEXT;
      v_reassigned BOOLEAN := FALSE;
      v_previous_status TEXT;
      v_status_change TEXT;
      v_previous_stage TEXT;
      v_next_stage TEXT;
      v_stage_change TEXT;
      v_previous_type TEXT;
      v_detail_changes TEXT;
      v_title_change TEXT;
      v_deadline_change TEXT;
      v_type TEXT;
      v_event_key TEXT;
      v_handoff_key TEXT;
      v_stage_labels CONSTANT JSONB := $labels$${JSON.stringify(stageLabels)}$labels$::JSONB;
      v_legacy_stage_labels CONSTANT JSONB := $labels$${JSON.stringify(legacyStageLabels)}$labels$::JSONB;
      v_status_labels CONSTANT JSONB := '{"not-started":"Not Started","ongoing":"Ongoing","completed":"Completed"}'::JSONB;
    BEGIN
      IF SESSION_USER IS DISTINCT FROM CURRENT_USER
        OR current_setting('absoluterevision.assignment_mutation', TRUE) IS DISTINCT FROM 'on' THEN
        RETURN NEW;
      END IF;
      IF TG_OP = 'INSERT' THEN
        IF v_actor IS NULL THEN
          RETURN NEW;
        END IF;
        v_type := 'assignment.created';
        v_email_kind := 'assigned';
        v_event_key := v_type || ':' || NEW.id::TEXT || ':created';
      ELSE
        -- Match the legacy schema migration so normalization creates no event.
        v_previous_status := CASE
          WHEN OLD.status IN ('completed', 'done') THEN 'completed'
          WHEN OLD.status = 'not-started' THEN 'not-started'
          ELSE 'ongoing'
        END;
        IF v_status_labels ->> NEW.status IS NOT NULL AND NEW.status IS DISTINCT FROM v_previous_status THEN
          v_status_change := 'Status: ' || (v_status_labels ->> v_previous_status) || ' → ' || (v_status_labels ->> NEW.status);
        END IF;
        -- Legacy rows may stage-normalize before their old status is canonicalized.
        IF OLD.progress_stage IS DISTINCT FROM NEW.progress_stage AND v_status_labels ->> OLD.status IS NOT NULL THEN
          v_previous_stage := COALESCE(
            v_stage_labels -> OLD.category ->> OLD.progress_stage,
            v_legacy_stage_labels ->> OLD.progress_stage,
            OLD.progress_stage
          );
          v_next_stage := COALESCE(
            v_stage_labels -> NEW.category ->> NEW.progress_stage,
            v_legacy_stage_labels ->> NEW.progress_stage,
            NEW.progress_stage
          );
          IF v_next_stage IS NOT NULL AND v_next_stage IS DISTINCT FROM v_previous_stage THEN
            v_stage_change := 'Progress: ' || v_previous_stage || ' → ' || v_next_stage;
          END IF;
        END IF;
        -- Old records are canonicalized on server startup. Ignore those equivalent values.
        v_previous_type := CASE lower(btrim(OLD.category))
          WHEN 'design' THEN 'Design'
          WHEN 'copywriting' THEN 'Copywriting'
          WHEN 'writing' THEN 'Copywriting'
          WHEN 'copy writing' THEN 'Copywriting'
          WHEN 'copy-writing' THEN 'Copywriting'
          WHEN 'dissertation' THEN 'Dissertation'
          WHEN 'presentation' THEN 'Presentation'
          WHEN 'website' THEN 'Website'
          ELSE 'Assignment'
        END;
        v_detail_changes := concat_ws(', ',
          CASE WHEN OLD.team_id IS NOT NULL AND OLD.team_id IS DISTINCT FROM NEW.team_id THEN 'Team' END,
          CASE WHEN COALESCE(OLD.assignee_user_id, OLD.user_id) IS DISTINCT FROM NEW.assignee_user_id
            AND OLD.assignee_user_id IS DISTINCT FROM NEW.assignee_user_id THEN 'Assignee' END,
          CASE WHEN OLD.category IS DISTINCT FROM NEW.category AND v_previous_type IS DISTINCT FROM NEW.category THEN 'Type' END,
          CASE WHEN OLD.priority IS DISTINCT FROM NEW.priority THEN 'Priority' END,
          CASE WHEN OLD.notes IS DISTINCT FROM NEW.notes THEN 'Notes' END
        );
        v_reassigned := COALESCE(OLD.assignee_user_id, OLD.user_id)
          IS DISTINCT FROM COALESCE(NEW.assignee_user_id, NEW.user_id);
        IF v_status_change IS NULL AND v_stage_change IS NULL AND v_detail_changes = ''
          AND OLD.title IS NOT DISTINCT FROM NEW.title
          AND (OLD.due_date, OLD.due_time) IS NOT DISTINCT FROM (NEW.due_date, NEW.due_time) THEN
          RETURN NEW;
        END IF;
        v_email_kind := CASE
          WHEN v_reassigned OR OLD.team_id IS DISTINCT FROM NEW.team_id THEN 'reassigned'
          WHEN v_status_change IS NOT NULL AND NEW.status = 'completed' THEN 'completed'
          WHEN v_status_change IS NOT NULL AND v_previous_status = 'completed' THEN 'reopened'
          WHEN OLD.priority IS DISTINCT FROM NEW.priority OR OLD.notes IS DISTINCT FROM NEW.notes
            OR (OLD.due_date, OLD.due_time) IS DISTINCT FROM (NEW.due_date, NEW.due_time) THEN 'updated'
        END;

        -- The inbox entry follows the destination team. Don't retain details from
        -- the source team, whose membership may later change independently.
        IF OLD.team_id IS DISTINCT FROM NEW.team_id THEN
          v_status_change := NULL;
          v_stage_change := NULL;
          v_detail_changes := 'Team';
        ELSE
          IF OLD.title IS DISTINCT FROM NEW.title THEN
            v_title_change := 'Title: ' ||
              left(regexp_replace(OLD.title, '[[:cntrl:]]+', ' ', 'g'), 160) || ' → ' ||
              left(regexp_replace(NEW.title, '[[:cntrl:]]+', ' ', 'g'), 160);
          END IF;
          IF (OLD.due_date, OLD.due_time) IS DISTINCT FROM (NEW.due_date, NEW.due_time) THEN
            v_deadline_change := 'Deadline: ' || concat_ws(' → ',
              COALESCE(to_char(OLD.due_date::TIMESTAMP, 'YYYY-MM-DD') || COALESCE(' ' || left(OLD.due_time::TEXT, 5), ''), 'No deadline'),
              COALESCE(to_char(NEW.due_date::TIMESTAMP, 'YYYY-MM-DD') || COALESCE(' ' || left(NEW.due_time::TEXT, 5), ''), 'No deadline')
            );
          END IF;
        END IF;

        v_type := CASE
          WHEN v_reassigned THEN 'assignment.reassigned'
          WHEN v_status_change IS NOT NULL THEN 'assignment.status-changed'
          WHEN v_stage_change IS NOT NULL THEN 'assignment.progress-changed'
          ELSE 'assignment.details-changed'
        END;
        v_event_key := v_type || ':' || NEW.id::TEXT || ':' || gen_random_uuid()::TEXT;
      END IF;

      IF v_email_kind IS NOT NULL AND v_actor <> NEW.assignee_user_id THEN
        INSERT INTO assignment_email_private.deliveries
          (event_key, assignment_id, team_id, actor_user_id, recipient_user_id, kind)
        SELECT v_event_key, NEW.id, NEW.team_id, v_actor, m.user_id, v_email_kind
        FROM public.team_memberships m
        WHERE m.team_id = NEW.team_id AND m.user_id = NEW.assignee_user_id
        ON CONFLICT (event_key, recipient_user_id) DO NOTHING;
      END IF;

      SELECT config.owner_user_id INTO v_owner
      FROM notifbox_private.assignment_status_inbox config
      JOIN public.team_memberships m ON m.user_id = config.owner_user_id
      WHERE config.singleton AND m.team_id = NEW.team_id;

      IF v_email_kind = 'reassigned' THEN
        DELETE FROM notifbox_private.push_deliveries d USING notifbox_private.notifications n
        WHERE d.workspace_id = n.workspace_id AND d.notification_id = n.id
          AND n.source_assignment_id = NEW.id AND n.type = '${assignmentHandoffType}';
      END IF;
      IF v_email_kind IN ('assigned', 'reassigned') AND v_actor <> NEW.assignee_user_id AND EXISTS (
        SELECT 1 FROM public.team_memberships m WHERE m.team_id = NEW.team_id AND m.user_id = NEW.assignee_user_id
      ) THEN
        v_handoff_key := '${assignmentHandoffType}:' || NEW.id::TEXT || ':' || split_part(v_event_key, ':', 3);
        PERFORM notifbox_private.publish_notification(
          'intake/' || NEW.assignee_user_id, v_handoff_key, '${assignmentHandoffType}',
          '${assignmentHandoffTitle}', '${assignmentHandoffBody}', ARRAY[NEW.assignee_user_id]
        );
        UPDATE notifbox_private.notifications
        SET source_assignment_id = NEW.id, source_assignment_team_id = NEW.team_id
        WHERE workspace_id = 'intake/' || NEW.assignee_user_id AND event_key = v_handoff_key;
        -- The owner receives the personal handoff when they are the assignee.
        IF v_owner = NEW.assignee_user_id THEN RETURN NEW; END IF;
      END IF;

      IF v_owner IS NULL THEN
        RETURN NEW;
      END IF;
      PERFORM notifbox_private.publish_notification(
        'intake/' || v_owner, v_event_key, v_type,
        CASE v_type WHEN 'assignment.created' THEN 'New assignment'
          WHEN 'assignment.reassigned' THEN 'Assignment reassigned'
          WHEN 'assignment.status-changed' THEN 'Assignment status changed'
          WHEN 'assignment.progress-changed' THEN 'Assignment progress changed' ELSE 'Assignment details changed' END,
        CASE WHEN TG_OP = 'INSERT' THEN 'An assignment was added to your team.'
          ELSE concat_ws(chr(10), v_status_change, v_stage_change, v_title_change, v_deadline_change,
            'Updated: ' || nullif(v_detail_changes, '')) END,
        ARRAY[v_owner]
      );
      UPDATE notifbox_private.notifications SET
        source_assignment_id = NEW.id, source_assignment_team_id = NEW.team_id
      WHERE workspace_id = 'intake/' || v_owner AND event_key = v_event_key;
      RETURN NEW;
    END $function$
  $status_ddl$;
  CREATE OR REPLACE TRIGGER notifbox_assignment_created
    AFTER INSERT ON public.assignments
    FOR EACH ROW EXECUTE FUNCTION notifbox_private.record_assignment_status_change();
  CREATE OR REPLACE TRIGGER notifbox_assignment_status_changed
    AFTER UPDATE OF status, progress_stage, title, due_date, due_time, notes, priority, category, assignee_user_id, team_id
    ON public.assignments
    FOR EACH ROW WHEN (
      (OLD.status, OLD.progress_stage, OLD.title, OLD.due_date, OLD.due_time, OLD.notes, OLD.priority, OLD.category, OLD.assignee_user_id, OLD.team_id)
      IS DISTINCT FROM
      (NEW.status, NEW.progress_stage, NEW.title, NEW.due_date, NEW.due_time, NEW.notes, NEW.priority, NEW.category, NEW.assignee_user_id, NEW.team_id)
    )
    EXECUTE FUNCTION notifbox_private.record_assignment_status_change();
`

export const visibleAssignmentNotification = `(n.source_assignment_id IS NULL OR EXISTS (
  SELECT 1 FROM public.assignments a
  JOIN public.team_memberships m ON m.team_id = a.team_id
  WHERE a.id = n.source_assignment_id
    AND a.team_id = n.source_assignment_team_id
    AND m.user_id = rn.recipient_id
    AND n.workspace_id = 'intake/' || m.user_id
    AND (n.type <> '${assignmentHandoffType}' OR a.assignee_user_id = m.user_id)
))`
