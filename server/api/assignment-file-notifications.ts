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
