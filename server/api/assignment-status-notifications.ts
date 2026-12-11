import { assignmentWorkflows } from "../../shared/assignment-workflows.js"

const editorialStages = assignmentWorkflows.Assignment
const designStages = assignmentWorkflows.Design
const stageLabels = Object.fromEntries([...editorialStages, ...designStages].map(({ value, label }) => [value, label]))
const legacyDesignStageLabels = Object.fromEntries(editorialStages.map(({ value }, index) => [value, designStages[index].label]))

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
      v_status_change TEXT;
      v_previous_stage TEXT;
      v_next_stage TEXT;
      v_stage_change TEXT;
      v_type TEXT;
      v_event_key TEXT;
      v_stage_labels CONSTANT JSONB := $labels$${JSON.stringify(stageLabels)}$labels$::JSONB;
      v_legacy_design_labels CONSTANT JSONB := $labels$${JSON.stringify(legacyDesignStageLabels)}$labels$::JSONB;
      v_status_labels CONSTANT JSONB := '{"not-started":"Not Started","ongoing":"Ongoing","completed":"Completed"}'::JSONB;
    BEGIN
      -- Match the legacy schema migration so normalization creates no event.
      v_previous_status := CASE
        WHEN OLD.status IN ('completed', 'done') THEN 'completed'
        WHEN OLD.status = 'not-started' THEN 'not-started'
        ELSE 'ongoing'
      END;
      IF v_status_labels ->> NEW.status IS NULL THEN
        RETURN NEW;
      END IF;
      IF NEW.status IS DISTINCT FROM v_previous_status THEN
        v_status_change := 'Status: ' || (v_status_labels ->> v_previous_status) || ' → ' || (v_status_labels ->> NEW.status);
      END IF;
      -- Legacy rows may stage-normalize before their old status is canonicalized.
      IF OLD.progress_stage IS DISTINCT FROM NEW.progress_stage AND v_status_labels ->> OLD.status IS NOT NULL THEN
        v_previous_stage := COALESCE(
          CASE WHEN OLD.category = 'Design' THEN v_legacy_design_labels ->> OLD.progress_stage END,
          v_stage_labels ->> OLD.progress_stage,
          CASE WHEN OLD.category = 'Design' THEN 'Concept' ELSE 'AI Draft' END
        );
        v_next_stage := v_stage_labels ->> NEW.progress_stage;
        IF v_next_stage IS NOT NULL AND v_next_stage IS DISTINCT FROM v_previous_stage THEN
          v_stage_change := 'Progress: ' || v_previous_stage || ' → ' || v_next_stage;
        END IF;
      END IF;
      IF v_status_change IS NULL AND v_stage_change IS NULL THEN
        RETURN NEW;
      END IF;

      SELECT config.owner_user_id INTO v_owner
      FROM notifbox_private.assignment_status_inbox config
      JOIN public.team_memberships m ON m.user_id = config.owner_user_id
      WHERE config.singleton AND m.team_id = NEW.team_id;
      IF NOT FOUND THEN
        RETURN NEW;
      END IF;

      v_type := CASE WHEN v_status_change IS NULL THEN 'assignment.progress-changed' ELSE 'assignment.status-changed' END;
      v_event_key := v_type || ':' || NEW.id::TEXT || ':' || gen_random_uuid()::TEXT;
      PERFORM notifbox_private.publish_notification(
        'intake/' || v_owner, v_event_key, v_type,
        CASE WHEN v_status_change IS NULL THEN 'Assignment progress changed' ELSE 'Assignment status changed' END,
        concat_ws(chr(10), v_status_change, v_stage_change),
        ARRAY[v_owner]
      );
      UPDATE notifbox_private.notifications SET
        source_assignment_id = NEW.id, source_assignment_team_id = NEW.team_id
      WHERE workspace_id = 'intake/' || v_owner AND event_key = v_event_key;
      RETURN NEW;
    END $function$
  $status_ddl$;
  CREATE OR REPLACE TRIGGER notifbox_assignment_status_changed
    AFTER UPDATE OF status, progress_stage ON public.assignments
    FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status OR OLD.progress_stage IS DISTINCT FROM NEW.progress_stage)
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
