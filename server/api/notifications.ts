import { createInboxHandler, createNotifboxServer, type InboxAdapter, type InboxScope, type PublishEvent } from "@clnsdzy/notifbox/server"

import { assignmentFileNotificationSchema } from "./assignment-file-notifications.js"
import { assignmentHandoffType, assignmentStatusNotificationSchema, visibleAssignmentNotification } from "./assignment-status-notifications.js"
import { deadlineReminderSchema } from "./deadline-reminder-schema.js"
import { notificationPushSchema } from "./notification-push-schema.js"
import { query as defaultQuery } from "./db.js"
import { HttpError, getQueryParam, getRequestOrigin, readRawBody, type ApiRequest, type ApiResponse } from "./http.js"
import { requireVerifiedUser } from "./session.js"

type Query = <T>(sql: string, params?: readonly unknown[]) => Promise<T[]>

type NotificationRow = {
  id: string
  eventKey: string
  type: string
  title: string
  body: string
  createdAt: string | Date
  readAt?: string | Date | null
  sequenceId?: string | number
}

type PageRow = NotificationRow & { sequenceId: string | number }

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
export const visibleNotification = `(n.source_submission_id IS NULL OR EXISTS (
  SELECT 1 FROM public.client_submissions s
  WHERE s.id = n.source_submission_id
    AND n.workspace_id = 'intake/' || s.owner_user_id
    AND s.notification_eligible
    AND s.converted_at IS NULL
    AND s.cleanup_started_at IS NULL
    AND s.submitted_at > clock_timestamp() - INTERVAL '14 days'
    AND EXISTS (SELECT 1 FROM public.client_submission_files f WHERE f.submission_id = s.id AND f.status = 'ready')
    AND (s.submitted_at <= clock_timestamp() - INTERVAL '24 hours' OR NOT EXISTS (
      SELECT 1 FROM public.client_submission_files f WHERE f.submission_id = s.id AND f.status = 'pending'
    ))
)) AND ${visibleAssignmentNotification}`

function canonical(row: NotificationRow) {
  return {
    id: row.id,
    eventKey: row.eventKey,
    type: row.type,
    title: row.title,
    body: row.body,
    createdAt: new Date(row.createdAt).toISOString(),
  }
}

function pageItem(row: NotificationRow) {
  return {
    ...canonical(row),
    readAt: row.readAt == null ? null : new Date(row.readAt).toISOString(),
  }
}

function safeCount(value: string | number | undefined, label: string) {
  const count = Number(value ?? 0)
  if (!Number.isSafeInteger(count) || count < 0) throw new RangeError(`${label} exceeds JavaScript's safe integer range`)
  return count
}

function inboxWorkspace(userId: string) {
  return `intake/${userId}`
}

function configuredOwnerUserId() {
  const ownerUserId = process.env.DROPBOX_OWNER_USER_ID?.trim()
  if (!ownerUserId) throw new HttpError(503, "Notifications are temporarily unavailable.")
  return ownerUserId
}

function configuredBrowserRole() {
  const serverUrl = process.env.NEON_DATABASE_URL
  const browserUrl = process.env.VITE_NEON_BROWSER_URL
  if (!serverUrl || !browserUrl) throw new HttpError(503, "Notifications are temporarily unavailable.")
  try {
    const serverRole = decodeURIComponent(new URL(serverUrl).username)
    const browserRole = decodeURIComponent(new URL(browserUrl).username)
    if (serverRole && browserRole && serverRole !== browserRole) return browserRole
  } catch { /* Convert malformed or unsafe configuration into a closed service. */ }
  throw new HttpError(503, "Notifications are temporarily unavailable.")
}

function quoteIdentifier(value: string) {
  return `"${value.replaceAll('"', '""')}"`
}

export async function initializeNotifboxSchema(query: Query, browserRole: string, ownerUserId?: string) {
  const role = quoteIdentifier(browserRole)
  const roleName = `convert_from(decode('${Buffer.from(browserRole).toString('hex')}', 'hex'), 'UTF8')`
  await query(`DO $migration$ BEGIN
    PERFORM pg_advisory_xact_lock(hashtext('absoluterevision:notifbox-schema'));
    IF to_regclass('notifbox_private.schema_versions') IS NOT NULL THEN
      IF EXISTS (SELECT 1 FROM notifbox_private.schema_versions WHERE version = 8 AND browser_role = ${roleName}) THEN
        RETURN;
      END IF;
    END IF;
    -- Assignment writers lock their assignment before appending to the inbox.
    LOCK TABLE public.assignments IN SHARE ROW EXCLUSIVE MODE;
    CREATE SCHEMA IF NOT EXISTS notifbox_private;
    CREATE TABLE IF NOT EXISTS notifbox_private.schema_versions (
      version INTEGER NOT NULL, browser_role TEXT NOT NULL, PRIMARY KEY (version, browser_role)
    );
    CREATE TABLE IF NOT EXISTS notifbox_private.notifications (
      sequence_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      id UUID NOT NULL DEFAULT gen_random_uuid(),
      workspace_id TEXT NOT NULL CHECK (workspace_id <> ''),
      event_key TEXT NOT NULL CHECK (event_key <> ''),
      type TEXT NOT NULL CHECK (type <> ''),
      title TEXT NOT NULL CHECK (title <> ''),
      body TEXT NOT NULL DEFAULT '',
      source_submission_id UUID,
      created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
      UNIQUE (workspace_id, event_key),
      UNIQUE (workspace_id, id, sequence_id)
    );
    CREATE TABLE IF NOT EXISTS notifbox_private.recipient_notifications (
      workspace_id TEXT NOT NULL CHECK (workspace_id <> ''),
      recipient_id TEXT NOT NULL CHECK (recipient_id <> ''),
      notification_id UUID NOT NULL,
      sequence_id BIGINT NOT NULL CHECK (sequence_id > 0),
      read_at TIMESTAMPTZ,
      dismissed_at TIMESTAMPTZ,
      PRIMARY KEY (workspace_id, recipient_id, notification_id),
      FOREIGN KEY (workspace_id, notification_id, sequence_id)
        REFERENCES notifbox_private.notifications (workspace_id, id, sequence_id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS notifbox_recipient_visible_page_idx
      ON notifbox_private.recipient_notifications (workspace_id, recipient_id, sequence_id DESC)
      WHERE dismissed_at IS NULL;
    CREATE INDEX IF NOT EXISTS notifbox_recipient_unread_idx
      ON notifbox_private.recipient_notifications (workspace_id, recipient_id)
      WHERE dismissed_at IS NULL AND read_at IS NULL;
    EXECUTE $publish_ddl$
      CREATE OR REPLACE FUNCTION notifbox_private.publish_notification(
        p_workspace_id TEXT, p_event_key TEXT, p_type TEXT, p_title TEXT,
        p_body TEXT, p_recipient_ids TEXT[], p_source_submission_id UUID DEFAULT NULL
      ) RETURNS JSONB LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $function$
      DECLARE v_notification notifbox_private.notifications%ROWTYPE;
      BEGIN
        IF p_workspace_id IS NULL OR p_workspace_id = '' OR p_event_key IS NULL OR p_event_key = ''
           OR p_type IS NULL OR p_type = '' OR p_title IS NULL OR p_title = '' OR p_body IS NULL
           OR p_recipient_ids IS NULL OR cardinality(p_recipient_ids) = 0
           OR EXISTS (SELECT 1 FROM unnest(p_recipient_ids) recipient_id WHERE recipient_id IS NULL OR recipient_id = '') THEN
          RAISE EXCEPTION 'invalid notification input' USING ERRCODE = '22023';
        END IF;

        INSERT INTO notifbox_private.notifications
          (workspace_id, event_key, type, title, body, source_submission_id)
        VALUES
          (p_workspace_id, p_event_key, p_type, p_title, p_body, p_source_submission_id)
        ON CONFLICT (workspace_id, event_key) DO NOTHING
        RETURNING * INTO v_notification;

        IF FOUND THEN
          INSERT INTO notifbox_private.recipient_notifications
            (workspace_id, recipient_id, notification_id, sequence_id)
          SELECT v_notification.workspace_id, recipients.recipient_id,
            v_notification.id, v_notification.sequence_id
          FROM (SELECT DISTINCT unnest(p_recipient_ids) AS recipient_id) recipients;
        ELSE
          SELECT * INTO STRICT v_notification FROM notifbox_private.notifications n
          WHERE n.workspace_id = p_workspace_id AND n.event_key = p_event_key;
        END IF;

        RETURN jsonb_build_object(
          'id', v_notification.id, 'eventKey', v_notification.event_key,
          'type', v_notification.type, 'title', v_notification.title,
          'body', v_notification.body, 'createdAt', v_notification.created_at
        );
      END $function$
    $publish_ddl$;
    EXECUTE $ready_ddl$
      CREATE OR REPLACE FUNCTION notifbox_private.publish_submission_ready(
        p_submission_id UUID, p_owner_user_id TEXT
      ) RETURNS JSONB LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $function$
      BEGIN
        IF p_owner_user_id IS NULL OR p_owner_user_id = '' OR NOT EXISTS (
          SELECT 1 FROM public.client_submissions s
          WHERE s.id = p_submission_id
            AND s.owner_user_id = p_owner_user_id
            AND s.notification_eligible
            AND s.converted_at IS NULL
            AND s.cleanup_started_at IS NULL
            AND s.submitted_at > clock_timestamp() - INTERVAL '14 days'
            AND EXISTS (SELECT 1 FROM public.client_submission_files f WHERE f.submission_id = s.id AND f.status = 'ready')
            AND (s.submitted_at <= clock_timestamp() - INTERVAL '24 hours' OR NOT EXISTS (
              SELECT 1 FROM public.client_submission_files f WHERE f.submission_id = s.id AND f.status = 'pending'
            ))
        ) THEN
          RETURN NULL;
        END IF;

        RETURN notifbox_private.publish_notification(
          'intake/' || p_owner_user_id, 'submission.ready:' || p_submission_id::TEXT,
          'submission.ready', 'New client submission', '', ARRAY[p_owner_user_id], p_submission_id
        );
      END $function$
    $ready_ddl$;
    ${assignmentStatusNotificationSchema}
    ${assignmentFileNotificationSchema}
    ${notificationPushSchema}
    ${deadlineReminderSchema}
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE, TRIGGER ON public.assignments, public.team_memberships FROM PUBLIC, ${role};
    IF to_regclass('public.teams') IS NOT NULL THEN
      REVOKE INSERT, UPDATE, DELETE, TRUNCATE, TRIGGER ON public.teams FROM PUBLIC, ${role};
    END IF;
    IF to_regclass('public.users') IS NOT NULL THEN
      REVOKE INSERT, UPDATE, DELETE, TRUNCATE, TRIGGER ON public.users FROM PUBLIC, ${role};
    END IF;
    INSERT INTO notifbox_private.schema_versions(version, browser_role)
    VALUES (3, ${roleName}), (4, ${roleName}), (5, ${roleName}), (6, ${roleName}), (7, ${roleName}), (8, ${roleName}) ON CONFLICT DO NOTHING;
    REVOKE ALL ON SCHEMA notifbox_private FROM PUBLIC, ${role};
    REVOKE ALL ON ALL TABLES IN SCHEMA notifbox_private FROM PUBLIC, ${role};
    REVOKE ALL ON ALL SEQUENCES IN SCHEMA notifbox_private FROM PUBLIC, ${role};
    REVOKE ALL ON FUNCTION notifbox_private.publish_notification(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT[], UUID) FROM PUBLIC, ${role};
    REVOKE ALL ON FUNCTION notifbox_private.publish_submission_ready(UUID, TEXT) FROM PUBLIC, ${role};
    REVOKE ALL ON FUNCTION notifbox_private.record_assignment_status_change() FROM PUBLIC, ${role};
    REVOKE ALL ON FUNCTION notifbox_private.record_assignment_file_upload(INTEGER, INTEGER) FROM PUBLIC, ${role};
    REVOKE ALL ON FUNCTION notifbox_private.enqueue_browser_push() FROM PUBLIC, ${role};
    REVOKE ALL ON FUNCTION notifbox_private.publish_deadline_reminders(TEXT, TIMESTAMPTZ) FROM PUBLIC, ${role};
    REVOKE ALL ON FUNCTION notifbox_private.reset_deadline_reminder_epoch() FROM PUBLIC, ${role};
    REVOKE ALL ON SCHEMA assignment_email_private FROM PUBLIC, ${role};
    REVOKE ALL ON assignment_email_private.deliveries FROM PUBLIC, ${role};
  END $migration$`)
  const access = await query<{ unsafe: boolean }>(`SELECT
    EXISTS (
      SELECT 1 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace ns ON ns.oid = c.relnamespace
      WHERE ns.nspname = 'public' AND c.relname IN ('assignments','users','teams','team_memberships')
        AND (has_any_column_privilege($1, c.oid, 'INSERT, UPDATE')
          OR has_table_privilege($1, c.oid, 'DELETE, TRUNCATE, TRIGGER'))
    ) OR
    has_schema_privilege($1, 'notifbox_private', 'USAGE') OR
    has_table_privilege($1, 'notifbox_private.notifications', 'SELECT, INSERT, UPDATE, DELETE') OR
    has_table_privilege($1, 'notifbox_private.recipient_notifications', 'SELECT, INSERT, UPDATE, DELETE') OR
    has_function_privilege($1, 'notifbox_private.publish_notification(text,text,text,text,text,text[],uuid)', 'EXECUTE') OR
    has_function_privilege($1, 'notifbox_private.publish_submission_ready(uuid,text)', 'EXECUTE') OR
    has_table_privilege($1, 'notifbox_private.assignment_status_inbox', 'SELECT, INSERT, UPDATE, DELETE') OR
    has_function_privilege($1, 'notifbox_private.record_assignment_status_change()', 'EXECUTE') OR
    has_function_privilege($1, 'notifbox_private.record_assignment_file_upload(integer,integer)', 'EXECUTE') OR
    has_function_privilege($1, 'notifbox_private.enqueue_browser_push()', 'EXECUTE') OR
    has_function_privilege($1, 'notifbox_private.publish_deadline_reminders(text,timestamptz)', 'EXECUTE') OR
    has_function_privilege($1, 'notifbox_private.reset_deadline_reminder_epoch()', 'EXECUTE') OR
    has_table_privilege($1, 'notifbox_private.push_devices', 'SELECT, INSERT, UPDATE, DELETE') OR
    has_schema_privilege($1, 'assignment_email_private', 'USAGE') OR
    has_table_privilege($1, 'assignment_email_private.deliveries', 'SELECT, INSERT, UPDATE, DELETE') OR
    has_table_privilege($1, 'notifbox_private.push_deliveries', 'SELECT, INSERT, UPDATE, DELETE') AS unsafe`, [browserRole])
  if (!access[0] || access[0].unsafe) throw new HttpError(503, "Remove browser access to the private notification store.")
  if (ownerUserId) {
    await query(`INSERT INTO notifbox_private.assignment_status_inbox (owner_user_id) VALUES ($1)
      ON CONFLICT (singleton) DO UPDATE SET owner_user_id = EXCLUDED.owner_user_id
      WHERE assignment_status_inbox.owner_user_id IS DISTINCT FROM EXCLUDED.owner_user_id`, [ownerUserId])
  }
}

let initPromise: Promise<void> | null = null

export function initNotifboxDb() {
  initPromise ??= (async () => {
    const { initClientSubmissionsDb } = await import("./client-submissions.js")
    await initClientSubmissionsDb()
    await initializeNotifboxSchema(defaultQuery, configuredBrowserRole(), process.env.DROPBOX_OWNER_USER_ID?.trim())
  })().catch((error) => {
    initPromise = null
    throw error
  })
  return initPromise
}

export function createInboxAdapter(query: Query = defaultQuery, { memberInbox = false } = {}): InboxAdapter {
  const visibleInboxItem = memberInbox
    ? `${visibleNotification} AND n.type IN ('${assignmentHandoffType}', 'assignment.comment', 'assignment.mention', 'assignment.overdue') AND n.source_assignment_id IS NOT NULL`
    : visibleNotification
  const adapter: InboxAdapter = {
    async publish(event: Required<PublishEvent>) {
      const rows = await query<{ notification: NotificationRow }>(`SELECT notifbox_private.publish_notification(
        $1, $2, $3, $4, $5, $6::TEXT[], NULL
      ) AS notification`, [event.workspaceId, event.eventKey, event.type, event.title, event.body, event.recipientIds])
      if (!rows[0]?.notification) throw new Error("Notification publication failed")
      return canonical(rows[0].notification)
    },

    async getInboxPage({ workspaceId, recipientId, limit, cursor }) {
      const rows = await query<PageRow>(`SELECT n.id, n.event_key AS "eventKey", n.type,
          COALESCE(NULLIF(btrim(source_assignment.title), ''), n.title) AS title, n.body,
          n.created_at AS "createdAt", rn.read_at AS "readAt", rn.sequence_id AS "sequenceId"
        FROM notifbox_private.recipient_notifications rn
        JOIN notifbox_private.notifications n
          ON n.workspace_id = rn.workspace_id AND n.id = rn.notification_id
        LEFT JOIN public.assignments source_assignment
          ON source_assignment.id = n.source_assignment_id AND source_assignment.team_id = n.source_assignment_team_id
        WHERE rn.workspace_id = $1 AND rn.recipient_id = $2 AND rn.dismissed_at IS NULL
          AND ($3::BIGINT IS NULL OR rn.sequence_id < $3::BIGINT)
          AND ${visibleInboxItem}
        ORDER BY rn.sequence_id DESC LIMIT $4`, [workspaceId, recipientId, cursor, limit + 1])
      const selected = rows.slice(0, limit)
      return {
        items: selected.map(pageItem),
        nextCursor: rows.length > limit ? String(selected.at(-1)?.sequenceId) : null,
      }
    },

    async listInbox(scope) {
      const items = []
      let cursor: string | null = null
      do {
        const page = await adapter.getInboxPage({ ...scope, limit: 100, cursor })
        items.push(...page.items.map(canonical))
        cursor = page.nextCursor
      } while (cursor !== null)
      return items
    },

    async getUnreadCount({ workspaceId, recipientId }) {
      const rows = await query<{ count: string | number }>(`SELECT COUNT(*) AS count
        FROM notifbox_private.recipient_notifications rn
        JOIN notifbox_private.notifications n
          ON n.workspace_id = rn.workspace_id AND n.id = rn.notification_id
        WHERE rn.workspace_id = $1 AND rn.recipient_id = $2
          AND rn.dismissed_at IS NULL AND rn.read_at IS NULL
          AND ${visibleInboxItem}`, [workspaceId, recipientId])
      return safeCount(rows[0]?.count, "unread count")
    },

    async markRead({ workspaceId, recipientId, notificationId }) {
      if (!uuidPattern.test(notificationId)) return false
      const rows = await query<{ changed: boolean }>(`UPDATE notifbox_private.recipient_notifications rn
        SET read_at = COALESCE(rn.read_at, clock_timestamp())
        FROM notifbox_private.notifications n
        WHERE rn.workspace_id = $1 AND rn.recipient_id = $2 AND rn.notification_id = $3
          AND rn.dismissed_at IS NULL AND n.workspace_id = rn.workspace_id AND n.id = rn.notification_id
          AND ${visibleInboxItem}
        RETURNING TRUE AS changed`, [workspaceId, recipientId, notificationId])
      return Boolean(rows[0]?.changed)
    },

    async dismiss({ workspaceId, recipientId, notificationId }) {
      if (!uuidPattern.test(notificationId)) return false
      const rows = await query<{ changed: boolean }>(`UPDATE notifbox_private.recipient_notifications rn
        SET dismissed_at = clock_timestamp()
        FROM notifbox_private.notifications n
        WHERE rn.workspace_id = $1 AND rn.recipient_id = $2 AND rn.notification_id = $3
          AND rn.dismissed_at IS NULL AND n.workspace_id = rn.workspace_id AND n.id = rn.notification_id
          AND ${visibleInboxItem}
        RETURNING TRUE AS changed`, [workspaceId, recipientId, notificationId])
      return Boolean(rows[0]?.changed)
    },

    async markAllRead({ workspaceId, recipientId }) {
      const rows = await query<{ id: string }>(`UPDATE notifbox_private.recipient_notifications rn
        SET read_at = clock_timestamp()
        FROM notifbox_private.notifications n
        WHERE rn.workspace_id = $1 AND rn.recipient_id = $2
          AND rn.dismissed_at IS NULL AND rn.read_at IS NULL
          AND n.workspace_id = rn.workspace_id AND n.id = rn.notification_id
          AND ${visibleInboxItem}
        RETURNING rn.notification_id AS id`, [workspaceId, recipientId])
      return safeCount(rows.length, "marked count")
    },
  }
  return Object.freeze(adapter)
}

export function createNotificationsFetchHandler(options: {
  adapter?: InboxAdapter
  resolveScope: (request: Request) => InboxScope | null | Promise<InboxScope | null>
}) {
  const server = createNotifboxServer({ adapter: options.adapter ?? createInboxAdapter() })
  return createInboxHandler({ server, resolveScope: options.resolveScope })
}

function copyResponseHeaders(response: Response, res: ApiResponse) {
  response.headers.forEach((value, name) => res.setHeader(name, value))
}

export async function toNotificationsFetchRequest(req: ApiRequest) {
  const headers = new Headers()
  for (const [name, value] of Object.entries(req.headers)) {
    if (Array.isArray(value)) value.forEach((item) => headers.append(name, item))
    else if (value !== undefined) headers.set(name, value)
  }
  let body: BodyInit | undefined
  if (req.method === "POST") {
    if (req.body && typeof req.body === "object" && !Buffer.isBuffer(req.body) && !(req.body instanceof ArrayBuffer)) {
      body = JSON.stringify(req.body)
      if (!headers.has("content-type")) headers.set("content-type", "application/json")
    } else {
      const raw = await readRawBody(req)
      body = raw.byteLength ? new Uint8Array(raw) : undefined
    }
  }
  return new Request(new URL(req.url ?? "/api/notifications", getRequestOrigin(req)), {
    method: req.method,
    headers,
    body,
  })
}

export async function handleNotificationsRequest(req: ApiRequest, res: ApiResponse) {
  const view = getQueryParam(req, "view")
  if (view === "assignment-update") {
    const user = await requireVerifiedUser(req)
    const { handleAssignmentMutation } = await import("./assignment-mutations.js")
    await handleAssignmentMutation(req, res, user.id)
    return
  }
  if (view === "assignment-read") {
    const user = await requireVerifiedUser(req)
    const { handleAssignmentRead } = await import("./assignment-collaboration.js")
    await handleAssignmentRead(req, res, user.id)
    return
  }
  if (view === "assignment-collaboration") {
    const user = await requireVerifiedUser(req)
    const { handleAssignmentCollaboration } = await import("./assignment-collaboration.js")
    await handleAssignmentCollaboration(req, res, user.id)
    return
  }
  if (view === "push-flush") {
    const user = await requireVerifiedUser(req)
    const { handlePushFlush } = await import("./notification-push.js")
    await handlePushFlush(req, res, user.id, process.env.DROPBOX_OWNER_USER_ID?.trim())
    return
  }
  if (view === "push-config" || view === "push-subscription") {
    const user = await requireVerifiedUser(req)
    const { handlePushPreference } = await import("./notification-push.js")
    await handlePushPreference(req, res, user.id, view)
    return
  }
  const ownerUserId = configuredOwnerUserId()
  const user = await requireVerifiedUser(req)
  await initNotifboxDb()

  const request = await toNotificationsFetchRequest(req)
  const handle = createNotificationsFetchHandler({
    adapter: createInboxAdapter(defaultQuery, { memberInbox: user.id !== ownerUserId }),
    resolveScope: () => ({ workspaceId: inboxWorkspace(user.id), recipientId: user.id }),
  })
  const response = await handle(request)
  copyResponseHeaders(response, res)
  res.status(response.status).end(await response.text())
}
