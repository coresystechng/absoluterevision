import { createPushDispatcher, createPushHandler, createWebPushSender } from "@clnsdzy/notifbox/push-server"

import { drainAssignmentEmail } from "./assignment-email.js"
import { assignmentHandoffBody, assignmentHandoffTitle, assignmentHandoffType, visibleAssignmentNotification } from "./assignment-status-notifications.js"
import { query as defaultQuery } from "./db.js"
import { deadlineReminderAllowed, deadlineReminderBody, deadlineReminderTitle, deadlineReminderType, overdueType } from "./deadline-reminder-schema.js"
import { getHeader, getRequestOrigin, HttpError, readJsonBody, requireMethod, sendJson, type ApiRequest, type ApiResponse } from "./http.js"
import { initNotifboxDb, visibleNotification } from "./notifications.js"

function pushConfig() {
  const { WEB_PUSH_ORIGIN: origin, WEB_PUSH_VAPID_SUBJECT: subject,
    WEB_PUSH_VAPID_PUBLIC_KEY: publicKey, WEB_PUSH_VAPID_PRIVATE_KEY: privateKey } = process.env
  if (!origin || !subject || !publicKey || !privateKey || !/^https:\/\/[^/]+$/.test(origin)) return null
  if (process.env.VERCEL_ENV === "preview"
    && ![process.env.VERCEL_BRANCH_URL, process.env.VERCEL_URL].some((host) => host && origin === `https://${host}`)) return null
  try {
    if (new URL(origin).origin !== origin) return null
    const createSender = (ttl?: string) => createWebPushSender({
      publicKey, privateKey, subject,
      fetch: (input, init) => {
        const headers = new Headers(init?.headers)
        if (ttl) headers.set("TTL", ttl)
        return fetch(input, {
          ...init, headers, signal: AbortSignal.any([AbortSignal.timeout(3500), ...(init?.signal ? [init.signal] : [])]),
        })
      },
    })
    const send = createSender()
    const sendReminder = createSender("60")
    return {
      origin, publicKey,
      send: (...args: Parameters<typeof send>) => (args[1].title === deadlineReminderTitle ? sendReminder : send)(...args),
    }
  } catch {
    return null
  }
}

type PushConfig = NonNullable<ReturnType<typeof pushConfig>>

export async function handlePushPreference(req: ApiRequest, res: ApiResponse, userId: string, view: string) {
  res.setHeader("Cache-Control", "private, no-store")
  const config = pushConfig()
  const requestOrigin = getRequestOrigin(req)
  const enabled = config?.origin === requestOrigin
  if (view === "push-config") {
    requireMethod(req, "GET")
    sendJson(res, 200, enabled ? { enabled, publicKey: config.publicKey } : { enabled })
    return
  }
  requireMethod(req, "POST")
  const origin = getHeader(req.headers, "origin")
  if (origin !== requestOrigin) throw new HttpError(403, "Browser push requires a same-origin request.")
  const body = await readJsonBody(req)
  const action = body?.action === "subscribe" ? "register" : body?.action === "unsubscribe" ? "removeDevice" : ""
  if (!action) throw new HttpError(400, "Choose a valid device action.")
  if (action === "register" && !enabled) throw new HttpError(503, "Browser push is unavailable on this site.")
  await initNotifboxDb()
  const workspace = `intake/${userId}`
  const handle = createPushHandler({
    resolveScope: () => ({ workspaceId: workspace, recipientId: userId }),
    adapter: {
      async getPushEnabled() { return enabled },
      async setPushEnabled() { return false },
      async registerPush({ subscription }) {
        if (!enabled) return false
        const rows = await defaultQuery(`INSERT INTO notifbox_private.push_devices
          (workspace_id, recipient_id, origin, vapid_public_key, endpoint, p256dh, auth)
          VALUES ($1, $2, $3, $4, $5, $6, $7)
          ON CONFLICT (origin, vapid_public_key, endpoint) DO UPDATE
          SET p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth
          WHERE push_devices.workspace_id = EXCLUDED.workspace_id AND push_devices.recipient_id = EXCLUDED.recipient_id
          RETURNING id`, [workspace, userId, config.origin, config.publicKey, subscription.endpoint, subscription.keys.p256dh, subscription.keys.auth])
        return rows.length === 1
      },
      async removePushDevice({ endpoint }) {
        await defaultQuery(`DELETE FROM notifbox_private.push_devices
          WHERE workspace_id = $1 AND recipient_id = $2 AND origin = $3 AND endpoint = $4`,
        [workspace, userId, requestOrigin, endpoint])
        return true
      },
    },
  })
  const response = await handle(new Request(new URL("/api/notifications", requestOrigin), {
    method: "POST",
    headers: { "content-type": "application/json", origin },
    body: JSON.stringify({ action, endpoint: body.endpoint, subscription: body.subscription }),
  }))
  sendJson(res, response.status, await response.json())
}

type PushScope = { assignmentId?: number; actorId?: string; submissionId?: string; deadlineRemindersOnly?: boolean }

const pushCopy = new Map([
  [assignmentHandoffType, [assignmentHandoffTitle, assignmentHandoffBody]],
  ["assignment.created", ["New assignment", "An assignment was added to your team."]],
  ["assignment.reassigned", ["Assignment reassigned", "An assignment was reassigned on your team."]],
  ["assignment.status-changed", ["Assignment status changed", "An assignment moved to a different status."]],
  ["assignment.progress-changed", ["Assignment progress updated", "An assignment moved to a different stage."]],
  ["assignment.details-changed", ["Assignment details updated", "Details on an assignment were updated."]],
  ["assignment.comment", ["New assignment comment", "A teammate commented on an assignment."]],
  ["assignment.mention", ["You were mentioned", "A teammate mentioned you on an assignment."]],
  [overdueType, ["Assignment overdue", "An assignment has passed its deadline."]],
  ["assignment.file-uploaded", ["Assignment file uploaded", "A file was added to an assignment."]],
  ["submission.ready", ["New client submission", "A submission is ready for review."]],
])

export function createPushDrain(config: PushConfig, owner: string | undefined, scope: PushScope = {}, query = defaultQuery) {
  return createPushDispatcher({
    send: config.send,
    async canDeliver({ notificationId, workspaceId, recipientId }) {
      const rows = await query(`SELECT 1 FROM notifbox_private.recipient_notifications rn
        JOIN notifbox_private.notifications n ON n.workspace_id = rn.workspace_id AND n.id = rn.notification_id
        WHERE rn.workspace_id = $1 AND rn.recipient_id = $2 AND n.id = $3
          AND rn.dismissed_at IS NULL AND rn.read_at IS NULL AND ${visibleNotification}
          AND n.created_at > now() - INTERVAL '2 days' AND ${deadlineReminderAllowed}`,
      [workspaceId, recipientId, notificationId])
      return rows.length === 1
    },
    adapter: {
      async claimPush() {
        const [row] = await query<{ id: string; leaseToken: string; attempt: number; notificationId: string;
          workspaceId: string; recipientId: string;
          type: string; reminderMinutes: number | null; assignmentId: number | null;
          submissionId: string | null; endpoint: string; p256dh: string; auth: string }>(`WITH candidate AS (
          SELECT d.id, n.type, n.source_assignment_id, n.source_submission_id, n.deadline_reminder_minutes
          FROM notifbox_private.push_deliveries d
          JOIN notifbox_private.push_devices device ON device.id = d.device_id
          JOIN notifbox_private.notifications n ON n.workspace_id = d.workspace_id AND n.id = d.notification_id
          WHERE ((d.workspace_id = $1 AND d.recipient_id = $2) OR (
              n.type IN ('${assignmentHandoffType}', 'assignment.comment', 'assignment.mention', '${overdueType}') AND d.workspace_id = 'intake/' || d.recipient_id
            ))
            AND device.origin = $3 AND device.vapid_public_key = $4
            AND d.due_at <= now()
            AND ($5::int IS NULL OR n.source_assignment_id = $5)
            AND ($6::text IS NULL OR EXISTS (
              SELECT 1 FROM public.assignments a JOIN public.team_memberships m ON a.team_id = m.team_id
              WHERE a.id = n.source_assignment_id AND a.team_id = n.source_assignment_team_id AND m.user_id = $6
            ))
            AND ($7::uuid IS NULL OR n.source_submission_id = $7)
            AND (NOT $8::boolean OR n.type IN ('${deadlineReminderType}', '${overdueType}'))
          ORDER BY CASE WHEN $8::boolean AND n.deadline_reminder_expires_at <= now() THEN 1 ELSE 0 END,
            CASE WHEN $5::integer IS NOT NULL AND n.type = '${assignmentHandoffType}' THEN 0 ELSE 1 END,
            d.due_at, d.id LIMIT 1 FOR UPDATE OF d SKIP LOCKED
        )
        UPDATE notifbox_private.push_deliveries d
        SET lease_token = gen_random_uuid(), due_at = now() + INTERVAL '45 seconds', attempts = attempts + 1
        FROM candidate, notifbox_private.push_devices device
        WHERE d.id = candidate.id AND d.device_id = device.id
        RETURNING d.id, d.lease_token AS "leaseToken", d.attempts AS attempt, d.notification_id AS "notificationId",
          d.workspace_id AS "workspaceId", d.recipient_id AS "recipientId",
          candidate.type, candidate.deadline_reminder_minutes AS "reminderMinutes",
          candidate.source_assignment_id AS "assignmentId", candidate.source_submission_id AS "submissionId",
          device.endpoint, device.p256dh, device.auth`,
        [owner ? `intake/${owner}` : null, owner ?? null, config.origin, config.publicKey, scope.assignmentId ?? null, scope.actorId ?? null,
          scope.submissionId ?? null, scope.deadlineRemindersOnly ?? false])
        if (!row) return null
        const path = row.assignmentId && Number.isSafeInteger(row.assignmentId) && row.assignmentId > 0
          ? `/assignments/${row.assignmentId}`
          : row.submissionId ? "/client-submissions" : "/notifications"
        const [title, body] = row.type === deadlineReminderType
          ? [deadlineReminderTitle, deadlineReminderBody(row.reminderMinutes)]
          : pushCopy.get(row.type) ?? ["Absolute Revision", "You have a new notification."]
        return {
          id: row.id, leaseToken: row.leaseToken, notificationId: row.notificationId, attempt: row.attempt,
          workspaceId: row.workspaceId, recipientId: row.recipientId,
          subscription: { endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth } },
          payload: { notifbox: 1, id: row.notificationId, title, body, path },
        }
      },
      async isPushClaimActive({ id, leaseToken }) {
        const rows = await query(`SELECT 1 FROM notifbox_private.push_deliveries d
          JOIN notifbox_private.notifications n ON n.workspace_id = d.workspace_id AND n.id = d.notification_id
          JOIN notifbox_private.recipient_notifications rn ON rn.workspace_id = d.workspace_id
            AND rn.recipient_id = d.recipient_id AND rn.notification_id = d.notification_id
          WHERE d.id = $1 AND d.lease_token = $2 AND d.due_at > now()
            AND ${deadlineReminderAllowed} AND ${visibleAssignmentNotification}`, [id, leaseToken])
        return rows.length === 1
      },
      async finishPush({ id, leaseToken, outcome, delaySeconds }) {
        const rows = outcome === "expired"
          ? await query(`DELETE FROM notifbox_private.push_devices
              WHERE id IN (SELECT device_id FROM notifbox_private.push_deliveries WHERE id = $1 AND lease_token = $2)
              RETURNING id`, [id, leaseToken])
          : outcome === "retry"
            ? await query(`UPDATE notifbox_private.push_deliveries SET lease_token = NULL, due_at = now() + make_interval(secs => $3)
                WHERE id = $1 AND lease_token = $2 RETURNING id`, [id, leaseToken, delaySeconds])
            : await query(`DELETE FROM notifbox_private.push_deliveries WHERE id = $1 AND lease_token = $2 RETURNING id`, [id, leaseToken])
        return rows.length === 1
      },
    },
  })
}

export async function drainNotificationPush(scope: PushScope = {}, limit = 4) {
  const config = pushConfig()
  const owner = process.env.DROPBOX_OWNER_USER_ID?.trim()
  if (!config) return
  try {
    await initNotifboxDb()
    return await createPushDrain(config, owner, scope).dispatch({ limit })
  } catch {
    console.warn("notification_push_dispatch_failed")
  }
}

export async function handlePushFlush(req: ApiRequest, res: ApiResponse, actorId: string, owner?: string) {
  requireMethod(req, "POST")
  res.setHeader("Cache-Control", "private, no-store")
  const origin = getRequestOrigin(req)
  if (getHeader(req.headers, "origin") === origin) {
    const pushEnabled = pushConfig()?.origin === origin
    const { assignmentId } = await readJsonBody(req)
    if (typeof assignmentId === "number" && Number.isSafeInteger(assignmentId) && assignmentId > 0 && assignmentId <= 2147483647) {
      const scope = { assignmentId, actorId }
      await Promise.all([
        drainAssignmentEmail(scope),
        pushEnabled ? drainNotificationPush(scope) : undefined,
      ])
    } else if (actorId === owner && assignmentId == null) {
      if (pushEnabled) await drainNotificationPush()
    } else {
      throw new HttpError(400, "Choose an assignment to refresh.")
    }
  }
  sendJson(res, 200, { ok: true })
}
