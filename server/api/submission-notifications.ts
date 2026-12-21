import { submissionMessage } from "./email-templates.js"
import { sendTransactionalEmail, configuredOrigin } from "./transactional-email.js"
import { initClientSubmissionsDb } from "./client-submissions.js"
import { query } from "./db.js"
import { HttpError } from "./http.js"
import { initNotifboxDb } from "./notifications.js"

const defaultBatchSize = 25
const maxBatchSize = 50

type PublishMode = "all" | "healthy" | "abandoned"

function boundedLimit(value: number | undefined) {
  if (value === undefined) return defaultBatchSize
  return Math.max(1, Math.min(maxBatchSize, Math.trunc(value)))
}

function configuredOwnerUserId() {
  const id = process.env.DROPBOX_OWNER_USER_ID
  if (!id) throw new HttpError(503, "Client submissions are temporarily unavailable.")
  return id
}

/**
 * Locks actionable source rows, publishes their stable Notifbox event, and
 * acknowledges only non-null (new or idempotently replayed) results in the same
 * transaction. A failed statement leaves the source marker pending for retry.
 */
export async function publishPendingSubmissionNotifications(options: {
  submissionId?: string
  limit?: number
  mode?: PublishMode
} = {}) {
  await initClientSubmissionsDb()
  await initNotifboxDb()
  const owner = configuredOwnerUserId()
  const mode = options.mode ?? "all"
  const rows = await query<{ id: string }>(`WITH candidates AS MATERIALIZED (
    SELECT s.id, s.owner_user_id FROM client_submissions s
    WHERE s.notification_eligible
      AND s.ready_notification_delivered_at IS NULL
      AND s.owner_user_id = $1
      AND ($2::uuid IS NULL OR s.id = $2::uuid)
      AND s.converted_at IS NULL AND s.cleanup_started_at IS NULL
      AND s.submitted_at > NOW() - INTERVAL '14 days'
      AND EXISTS (SELECT 1 FROM client_submission_files f WHERE f.submission_id = s.id AND f.status = 'ready')
      AND (s.submitted_at <= NOW() - INTERVAL '24 hours'
        OR NOT EXISTS (SELECT 1 FROM client_submission_files f WHERE f.submission_id = s.id AND f.status = 'pending'))
      AND ($3 = 'all'
        OR ($3 = 'healthy' AND NOT EXISTS (
          SELECT 1 FROM client_submission_files f WHERE f.submission_id = s.id AND f.status = 'pending'))
        OR ($3 = 'abandoned' AND s.submitted_at <= NOW() - INTERVAL '24 hours' AND EXISTS (
          SELECT 1 FROM client_submission_files f WHERE f.submission_id = s.id AND f.status = 'pending')))
    ORDER BY s.submitted_at, s.id LIMIT $4 FOR UPDATE SKIP LOCKED
  ), published AS MATERIALIZED (
    SELECT c.id, notifbox_private.publish_submission_ready(c.id, c.owner_user_id) AS notification
    FROM candidates c
  ) UPDATE client_submissions s SET ready_notification_delivered_at = NOW()
    FROM published p WHERE s.id = p.id AND p.notification IS NOT NULL
    RETURNING s.id`, [owner, options.submissionId ?? null, mode, boundedLimit(options.limit)])
  // Only the transaction that first acknowledges a submission can email its owner.
  if (rows.length && configuredOrigin()) {
    try {
      const [notice] = await query<{ email: string; files: number; submissions: number }>(`
        SELECT u.email, count(DISTINCT s.id)::integer AS submissions, count(*)::integer AS files FROM client_submissions s
        JOIN public.users u ON u.id = s.owner_user_id
        JOIN client_submission_files f ON f.submission_id = s.id AND f.status = 'ready'
        WHERE s.owner_user_id = $1 AND s.id = ANY($2::uuid[])
          AND s.converted_at IS NULL AND s.cleanup_started_at IS NULL
        GROUP BY u.email`, [owner, rows.map(row => row.id)])
      if (notice && !await sendTransactionalEmail(notice.email, origin =>
        submissionMessage(origin, notice.files, notice.submissions))) {
        console.warn("submission_email_not_sent")
      }
    } catch {
      console.warn("submission_email_lookup_failed")
    }
  }
  return { published: rows.length, failed: 0 }
}

/** Reconciles usable partial intakes whose remaining uploads were abandoned. */
export function reconcileAbandonedSubmissionNotifications(limit = defaultBatchSize) {
  return publishPendingSubmissionNotifications({ limit, mode: "abandoned" })
}

export async function maintainSubmissionNotifications() {
  // Separate bounded pools stop old abandoned partials crowding healthy newly
  // completed submissions out of a maintenance run.
  const healthy = await publishPendingSubmissionNotifications({ mode: "healthy" })
  const abandoned = await reconcileAbandonedSubmissionNotifications()
  return {
    published: healthy.published + abandoned.published,
    failed: healthy.failed + abandoned.failed,
  }
}
