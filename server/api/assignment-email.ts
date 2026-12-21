import { initFilesDb, query } from "./db.js"
import { createGmailTransport, gmailSmtpConfiguration, isSingleEmailAddress } from "./gmail-smtp.js"

import { assignmentMessage, type AssignmentKind } from "./email-templates.js"
import { configuredOrigin } from "./transactional-email.js"

type AssignmentEmail = {
  id: string
  leaseToken: string
  assignmentId: number
  kind: AssignmentKind
  attempts: number
}

type DeliveryScope = { assignmentId: number; actorId: string }

async function claimEmail(scope?: DeliveryScope) {
  const [job] = await query<AssignmentEmail>(`WITH candidate AS (
    SELECT id FROM assignment_email_private.deliveries
    WHERE outcome IS NULL AND due_at <= clock_timestamp()
      AND ($1::INTEGER IS NULL OR (assignment_id = $1 AND actor_user_id = $2))
    ORDER BY due_at, created_at LIMIT 1 FOR UPDATE SKIP LOCKED
  )
  UPDATE assignment_email_private.deliveries d
  SET lease_token = gen_random_uuid(), due_at = clock_timestamp() + INTERVAL '2 minutes',
    attempts = d.attempts + 1
  FROM candidate WHERE d.id = candidate.id
  RETURNING d.id, d.lease_token AS "leaseToken", d.assignment_id AS "assignmentId", d.kind, d.attempts`,
  [scope?.assignmentId ?? null, scope?.actorId ?? null])
  return job
}

async function currentRecipient(job: AssignmentEmail) {
  const [recipient] = await query<{ email: string; title: string; due: string | null }>(`SELECT u.email, a.title,
      to_char(a.due_date, 'DD Mon YYYY') || COALESCE(to_char(a.due_time, ' · HH24:MI') || ' WAT', '') AS due
    FROM assignment_email_private.deliveries d
    JOIN public.assignments a ON a.id = d.assignment_id AND a.team_id = d.team_id
      AND (
        a.assignee_user_id = d.recipient_user_id
        OR d.kind IN ('review-submitted', 'blocked', 'extension-requested')
      )
    JOIN public.team_memberships m ON m.team_id = a.team_id AND m.user_id = d.recipient_user_id
    JOIN public.users u ON u.id = m.user_id
    WHERE d.id = $1 AND d.lease_token = $2 AND d.due_at > clock_timestamp()
      AND d.created_at > clock_timestamp() - INTERVAL '7 days'
      AND (d.file_id IS NULL OR EXISTS (
        SELECT 1 FROM public.assignment_files f WHERE f.id = d.file_id
          AND f.assignment_id = a.id AND f.category = 'brief' AND f.status = 'ready'
      ))`, [job.id, job.leaseToken])
  const email = recipient?.email.trim()
  return email && isSingleEmailAddress(email) ? { ...recipient, email } : null
}

type Outcome = "sent" | "skipped" | "failed" | "retry"

async function finishEmail(job: AssignmentEmail, outcome: Outcome) {
  const delaySeconds = Math.min(300 * 2 ** (job.attempts - 1), 3600)
  await query(`UPDATE assignment_email_private.deliveries
    SET lease_token = NULL, outcome = $3, due_at = clock_timestamp() + make_interval(secs => $4)
    WHERE id = $1 AND lease_token = $2`,
  [job.id, job.leaseToken, outcome === "retry" ? null : outcome, delaySeconds])
}

async function deliverEmail(
  job: AssignmentEmail,
  origin: string,
  smtp: NonNullable<ReturnType<typeof gmailSmtpConfiguration>>,
): Promise<Outcome> {
  const recipient = await currentRecipient(job)
  if (!recipient) return "skipped"
  if (job.attempts > 5) return "failed"

  try {
    const transport = createGmailTransport(smtp, {
      connectionTimeout: 3000, greetingTimeout: 3000, socketTimeout: 4000,
    })
    const result = await transport.sendMail({
      from: smtp.from,
      to: { name: "", address: recipient.email },
      ...assignmentMessage(origin, job.kind, job.assignmentId, recipient.title, recipient.due),
      messageId: `<abrev-assignment-${job.id}@${new URL(origin).hostname}>`,
    })
    if (result.accepted.length) return "sent"
    return "failed"
  } catch (error) {
    const smtpError = error as { code?: string; responseCode?: number }
    const code = smtpError?.responseCode
    const permanent = smtpError?.code === "EAUTH" || Boolean(code && code >= 500 && code < 600)
    console.warn("assignment_email_delivery_failed", {
      jobId: job.id, attempt: job.attempts, smtpStatus: typeof code === "number" ? code : undefined,
    })
    return permanent || job.attempts >= 5 ? "failed" : "retry"
  }
}

export async function drainAssignmentEmail(scope?: DeliveryScope) {
  const report = { sent: 0, skipped: 0, failed: 0, retry: 0 }
  const origin = configuredOrigin()
  if (!origin) return report
  const smtp = gmailSmtpConfiguration()
  if (!smtp) {
    console.warn("assignment_email_configuration_invalid")
    return { ...report, failed: 1 }
  }
  try {
    await initFilesDb()
    const deadline = Date.now() + 8000
    for (let index = 0; index < (scope ? 3 : 8) && Date.now() < deadline; index++) {
      const job = await claimEmail(scope)
      if (!job) break
      const result = await deliverEmail(job, origin, smtp)
      await finishEmail(job, result)
      report[result]++
    }
  } catch {
    console.warn("assignment_email_dispatch_failed")
    report.failed++
  }
  return report
}
