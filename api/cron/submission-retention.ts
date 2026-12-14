import { timingSafeEqual } from "node:crypto"
import { publishPendingAssignmentFileNotifications } from "../../server/api/assignment-file-notifications.js"
import { drainAssignmentEmail } from "../../server/api/assignment-email.js"
import { cleanupExpiredSubmissions } from "../../server/api/submission-retention.js"
import { maintainSubmissionNotifications } from "../../server/api/submission-notifications.js"
import { drainNotificationPush } from "../../server/api/notification-push.js"
import { getHeader, getQueryParam, handleApiError, HttpError, requireMethod, sendJson, type ApiRequest, type ApiResponse } from "../../server/api/http.js"

export default async function handler(req: ApiRequest, res: ApiResponse) {
  res.setHeader("Cache-Control", "no-store")
  try {
    requireMethod(req, "GET")
    const secret = process.env.CRON_SECRET
    if (!secret) throw new HttpError(503, "Scheduled cleanup is not configured.")
    const supplied = Buffer.from(getHeader(req.headers, "authorization") ?? "")
    const expected = Buffer.from(`Bearer ${secret}`)
    if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) throw new HttpError(401, "Unauthorized.")
    const assignmentFileNotifications = await publishPendingAssignmentFileNotifications()
      .then((published) => ({ published, failed: 0 }))
      .catch(() => {
        console.error("assignment_file_notification_maintenance_failed")
        return { published: 0, failed: 1 }
      })
    if (getQueryParam(req, "task") === "push") {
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
