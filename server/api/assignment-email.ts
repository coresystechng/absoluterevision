import { initFilesDb, query } from "./db.js"
import { createGmailTransport, gmailSmtpConfiguration, isSingleEmailAddress } from "./gmail-smtp.js"

const emailCopy = {
  assigned: ["New assignment", "An assignment was assigned to you in Absolute Revision."],
  reassigned: ["Assignment reassigned to you", "An existing assignment was reassigned to you in Absolute Revision."],
  updated: ["Assignment details updated", "Important details for one of your assignments changed."],
  completed: ["Assignment completed", "One of your assignments was marked complete."],
  reopened: ["Assignment reopened", "One of your completed assignments was reopened."],
  brief: ["Assignment brief updated", "A brief file was added to one of your assignments."],
}

type AssignmentEmail = {
  id: string
  leaseToken: string
  assignmentId: number
  kind: keyof typeof emailCopy
  attempts: number
}

function configuredOrigin() {
  if (process.env.VERCEL_ENV === "preview") return null
  const configured = process.env.ASSIGNMENT_EMAIL_ORIGIN
    ?? (process.env.VERCEL_ENV === "production" ? process.env.WEB_PUSH_ORIGIN : undefined)
  const value = configured?.trim().replace(/\/$/, "")
  if (!value) return null
  try {
    const url = new URL(value)
    return url.protocol === "https:" && url.origin === value && /^[a-z0-9.-]+$/.test(url.hostname) ? value : null
  } catch {
    return null
  }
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
  const [recipient] = await query<{ email: string }>(`SELECT u.email
    FROM assignment_email_private.deliveries d
    JOIN public.assignments a ON a.id = d.assignment_id AND a.team_id = d.team_id
      AND a.assignee_user_id = d.recipient_user_id
    JOIN public.team_memberships m ON m.team_id = a.team_id AND m.user_id = d.recipient_user_id
    JOIN public.users u ON u.id = m.user_id
    WHERE d.id = $1 AND d.lease_token = $2 AND d.due_at > clock_timestamp()
      AND d.created_at > clock_timestamp() - INTERVAL '7 days'
      AND (d.file_id IS NULL OR EXISTS (
        SELECT 1 FROM public.assignment_files f WHERE f.id = d.file_id
          AND f.assignment_id = a.id AND f.category = 'brief' AND f.status = 'ready'
      ))`, [job.id, job.leaseToken])
  const email = recipient?.email.trim()
  return email && isSingleEmailAddress(email) ? email : null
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

  const [subject, body] = emailCopy[job.kind]
  const link = new URL(`/assignments/${job.assignmentId}`, origin).href
  try {
    const transport = createGmailTransport(smtp, {
      connectionTimeout: 3000, greetingTimeout: 3000, socketTimeout: 4000,
    })
    const result = await transport.sendMail({
      from: smtp.from,
      to: { name: "", address: recipient },
      subject,
      text: `${body}\n\nOpen in AbRev: ${link}`,
      html: `<html lang="en"><body><p>${body}</p><p><a href="${link}">Open in AbRev</a></p></body></html>`,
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
