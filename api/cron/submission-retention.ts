import { timingSafeEqual } from "node:crypto"
import { publishPendingAssignmentFileNotifications } from "../../server/api/assignment-file-notifications.js"
import { drainAssignmentEmail } from "../../server/api/assignment-email.js"
import { cleanupExpiredSubmissions } from "../../server/api/submission-retention.js"
import { maintainSubmissionNotifications } from "../../server/api/submission-notifications.js"
import { drainNotificationPush } from "../../server/api/notification-push.js"
import { query } from "../../server/api/db.js"
import { nextDeadlineReminderAt } from "../../server/api/deadline-reminder-schema.js"
import { initNotifboxDb } from "../../server/api/notifications.js"
import { getHeader, getQueryParam, handleApiError, HttpError, requireMethod, sendJson, type ApiRequest, type ApiResponse } from "../../server/api/http.js"

export default async function handler(req: ApiRequest, res: ApiResponse) {
  res.setHeader("Cache-Control", "no-store")
  try {
    requireMethod(req, "GET")
    const task = getQueryParam(req, "task")
    const reminders = task === "deadline-reminders"
    const secret = reminders ? process.env.DEADLINE_REMINDER_SECRET : process.env.CRON_SECRET
    if (!secret || (reminders && process.env.VERCEL_ENV === "preview")) throw new HttpError(503, "Scheduled task is not configured.")
    const supplied = Buffer.from(getHeader(req.headers, "authorization") ?? "")
    const expected = Buffer.from(`Bearer ${secret}`)
    if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) throw new HttpError(401, "Unauthorized.")
    if (reminders) {
      const owner = process.env.DROPBOX_OWNER_USER_ID?.trim()
      if (!owner) throw new HttpError(503, "Deadline reminders are not configured.")
      await initNotifboxDb()
      const [result] = await query<{ published: number; nextCheckAt: number | null }>(
        `SELECT notifbox_private.publish_deadline_reminders($1, statement_timestamp()) AS published,
          ${nextDeadlineReminderAt} AS "nextCheckAt"`, [owner],
      )
      const push = await drainNotificationPush({ deadlineRemindersOnly: true }, 12)
      const hasMore = result.published === 100 || Boolean(push && (push.retry > 0 || push.claimed >= 12))
      if (!push && result.published > 0) console.warn("deadline_reminder_push_unavailable")
      sendJson(res, 200, {
        published: result.published, push: push ?? null, nextCheckAt: hasMore ? Date.now() : result.nextCheckAt,
      })
      return
    }
    const assignmentFileNotifications = await publishPendingAssignmentFileNotifications()
      .then((published) => ({ published, failed: 0 }))
      .catch(() => {
        console.error("assignment_file_notification_maintenance_failed")
        return { published: 0, failed: 1 }
      })
    if (task === "push") {
      const push = await drainNotificationPush({}, 8)
      sendJson(res, push && !assignmentFileNotifications.failed ? 200 : 503, { push: push ?? null, assignmentFileNotifications })
      return
    }
    let notifications = { published: 0, failed: 0 }
    try {
      notifications = await maintainSubmissionNotifications()
    } catch {
      notifications.failed = 1
      console.error("submission_notification_maintenance_failed")
    }
    const [cleanup, assignmentEmail] = await Promise.all([
      cleanupExpiredSubmissions(),
      drainAssignmentEmail(),
    ])
    await drainNotificationPush({}, 8)
    const result = { ...cleanup, notifications, assignmentFileNotifications, assignmentEmail }
    sendJson(res, cleanup.failed || notifications.failed || assignmentFileNotifications.failed || assignmentEmail.failed ? 503 : 200, result)
  } catch (error) { handleApiError(res, error) }
}
