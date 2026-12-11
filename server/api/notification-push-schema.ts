export const notificationPushSchema = `
  CREATE TABLE IF NOT EXISTS notifbox_private.push_devices (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id TEXT NOT NULL,
    recipient_id TEXT NOT NULL,
    origin TEXT NOT NULL,
    vapid_public_key TEXT NOT NULL,
    endpoint TEXT NOT NULL,
    p256dh TEXT NOT NULL,
    auth TEXT NOT NULL,
    UNIQUE (origin, vapid_public_key, endpoint)
  );
  CREATE INDEX IF NOT EXISTS notifbox_push_device_scope_idx
    ON notifbox_private.push_devices (workspace_id, recipient_id, origin, vapid_public_key);
  CREATE TABLE IF NOT EXISTS notifbox_private.push_deliveries (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    device_id UUID NOT NULL REFERENCES notifbox_private.push_devices(id) ON DELETE CASCADE,
    workspace_id TEXT NOT NULL,
    recipient_id TEXT NOT NULL,
    notification_id UUID NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    due_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    lease_token UUID,
    FOREIGN KEY (workspace_id, recipient_id, notification_id)
      REFERENCES notifbox_private.recipient_notifications(workspace_id, recipient_id, notification_id) ON DELETE CASCADE,
    UNIQUE (device_id, notification_id)
  );
  CREATE INDEX IF NOT EXISTS notifbox_push_due_idx
    ON notifbox_private.push_deliveries (due_at, id);
  EXECUTE $push_ddl$
    CREATE OR REPLACE FUNCTION notifbox_private.enqueue_browser_push()
    RETURNS TRIGGER LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $function$
    BEGIN
      INSERT INTO notifbox_private.push_deliveries (device_id, workspace_id, recipient_id, notification_id)
      SELECT id, NEW.workspace_id, NEW.recipient_id, NEW.notification_id
      FROM notifbox_private.push_devices
      WHERE workspace_id = NEW.workspace_id AND recipient_id = NEW.recipient_id;
      RETURN NEW;
    END $function$
  $push_ddl$;
  CREATE OR REPLACE TRIGGER notifbox_enqueue_browser_push
    AFTER INSERT ON notifbox_private.recipient_notifications
    FOR EACH ROW EXECUTE FUNCTION notifbox_private.enqueue_browser_push();
`
