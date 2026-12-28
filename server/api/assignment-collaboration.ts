import { blockedReasons, canApproveReview, canCollaborateOnAssignment, canRequestExtension, canSubmitForReview } from "../../shared/permissions.js"
import { getFinalWorkflowStage, isAssignmentType } from "../../shared/assignment-workflows.js"
import { refreshDeadlineReminderClock } from "./deadline-reminder-clock.js"
import { getAssignmentForUser, listAssignmentActivities, listAssignmentsForUser } from "./assignment-reads.js"
import { initFilesDb, query } from "./db.js"
import { HttpError, readJsonBody, requireMethod, sendJson, type ApiRequest, type ApiResponse } from "./http.js"
import { initNotifboxDb } from "./notifications.js"
import { getAssignmentActivityActor } from "./assignment-activity-actor.js"
import { actorIsOwner, permissionActor } from "./permissions.js"

const mentionPattern = /@([a-zA-Z0-9._-]{2,64})/g

function positiveId(value: unknown) {
  return typeof value === "number" && Number.isInteger(value) && value > 0 && value <= 2147483647
}

function cleanText(value: unknown, max = 4000) {
  if (typeof value !== "string") return ""
  const text = value.replaceAll("\0", "").trim()
  return text.length > max ? text.slice(0, max) : text
}

async function loadActor(userId: string, assignmentId: number) {
  const assignment = await getAssignmentForUser(userId, assignmentId)
  if (!assignment) throw new HttpError(404, "Assignment not found.")
  const actor = permissionActor({
    userId,
    role: assignment.current_user_role === "admin" ? "admin" : "member",
    assigneeUserId: assignment.assignee_user_id,
    status: assignment.status,
    reviewState: assignment.review_state,
  })
  return { assignment, actor }
}

async function addActivity(assignmentId: number, userId: string, actorName: string, message: string) {
  await query(
    `INSERT INTO assignment_activities (assignment_id, user_id, actor_name, action, message)
     VALUES ($1, $2, $3, 'updated', $4)`,
    [assignmentId, userId, actorName, message],
  )
}

async function notifyTeamAdmins(assignmentId: number, teamId: number, actorId: string, type: string, title: string, body: string) {
  const admins = await query<{ user_id: string }>(
    `SELECT user_id FROM team_memberships WHERE team_id = $1 AND role = 'admin' AND user_id <> $2`,
    [teamId, actorId],
  )
  const owner = process.env.DROPBOX_OWNER_USER_ID?.trim()
  const recipients = new Set(admins.map((row) => row.user_id))
  if (owner && owner !== actorId) recipients.add(owner)
  for (const recipient of recipients) {
    const member = await query<{ user_id: string }>(
      `SELECT user_id FROM team_memberships WHERE team_id = $1 AND user_id = $2
       UNION SELECT $2 WHERE $3::boolean`,
      [teamId, recipient, actorIsOwner(recipient)],
    )
    if (!member[0]) continue
    const eventKey = `${type}:${assignmentId}:${recipient}:${Date.now()}`
    await query(
      `SELECT notifbox_private.publish_notification($1, $2, $3, $4, $5, ARRAY[$6]::text[])`,
      [`intake/${recipient}`, eventKey, type, title, body, recipient],
    ).catch(() => undefined)
    await query(
      `UPDATE notifbox_private.notifications
       SET source_assignment_id = $1, source_assignment_team_id = $2
       WHERE workspace_id = $3 AND event_key = $4`,
      [assignmentId, teamId, `intake/${recipient}`, eventKey],
    ).catch(() => undefined)
  }
}

async function notifyUser(assignmentId: number, teamId: number, recipient: string, type: string, title: string, body: string, eventId = Date.now()) {
  const eligible = await query<{ user_id: string }>(
    `SELECT user_id FROM team_memberships WHERE team_id = $1 AND user_id = $2`,
    [teamId, recipient],
  )
  if (!eligible[0]) return
  const eventKey = `${type}:${assignmentId}:${eventId}`
  await query(
    `SELECT notifbox_private.publish_notification($1, $2, $3, $4, $5, ARRAY[$6]::text[])`,
    [`intake/${recipient}`, eventKey, type, title, body, recipient],
  ).catch(() => console.error("assignment_notification_publish_failed", type))
  await query(
    `UPDATE notifbox_private.notifications
     SET source_assignment_id = $1, source_assignment_team_id = $2
     WHERE workspace_id = $3 AND event_key = $4`,
    [assignmentId, teamId, `intake/${recipient}`, eventKey],
  ).catch(() => console.error("assignment_notification_link_failed", type))
}

async function queueEmail(assignmentId: number, teamId: number, actorId: string, recipientId: string, kind: string) {
  if (actorId === recipientId) return
  await query(
    `INSERT INTO assignment_email_private.deliveries
      (event_key, assignment_id, team_id, actor_user_id, recipient_user_id, kind)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (event_key, recipient_user_id) DO NOTHING`,
    [`${kind}:${assignmentId}:${recipientId}:${Date.now()}`, assignmentId, teamId, actorId, recipientId, kind],
  ).catch(() => undefined)
}

async function queueAdminEmails(assignmentId: number, teamId: number, actorId: string, kind: string) {
  const admins = await query<{ user_id: string }>(
    `SELECT user_id FROM team_memberships WHERE team_id = $1 AND role = 'admin' AND user_id <> $2`,
    [teamId, actorId],
  )
  for (const admin of admins) {
    await queueEmail(assignmentId, teamId, actorId, admin.user_id, kind)
  }
}

async function notifyMentions(assignmentId: number, teamId: number, actorId: string, mentions: string[], commentId: number) {
  if (!mentions.length) return new Set<string>()
  const members = await query<{ user_id: string; display_name: string | null; email: string }>(
    `SELECT m.user_id, u.display_name, u.email
     FROM team_memberships m JOIN users u ON u.id = m.user_id
     WHERE m.team_id = $1`,
    [teamId],
  )
  const notified = new Set<string>()
  for (const mention of mentions) {
    const token = mention.toLowerCase()
    const match = members.find((member) => {
      const local = member.email.split("@")[0]?.toLowerCase()
      const name = member.display_name?.trim().toLowerCase().replaceAll(" ", "")
      return member.user_id.toLowerCase() === token || local === token || name === token
    })
    if (!match || match.user_id === actorId || notified.has(match.user_id)) continue
    notified.add(match.user_id)
    await notifyUser(assignmentId, teamId, match.user_id, "assignment.mention", "You were mentioned", "A teammate mentioned you on an assignment.", commentId)
  }
  return notified
}

export async function handleAssignmentRead(req: ApiRequest, res: ApiResponse, userId: string) {
  requireMethod(req, "POST")
  const body = await readJsonBody<Record<string, unknown>>(req) ?? {}
  await initFilesDb()
  if (body.action === "list") {
    const teamId = body.teamId == null ? null : Number(body.teamId)
    sendJson(res, 200, { assignments: await listAssignmentsForUser(userId, Number.isInteger(teamId) ? teamId : null) })
    return
  }
  if (body.action === "get" && positiveId(body.id)) {
    sendJson(res, 200, { assignment: await getAssignmentForUser(userId, body.id as number) })
    return
  }
  if (body.action === "activities" && positiveId(body.id)) {
    sendJson(res, 200, { activities: await listAssignmentActivities(userId, body.id as number) })
    return
  }
  throw new HttpError(400, "Choose a valid assignment read.")
}

export async function handleAssignmentCollaboration(req: ApiRequest, res: ApiResponse, userId: string) {
  requireMethod(req, "POST")
  const body = await readJsonBody<Record<string, unknown>>(req) ?? {}
  const assignmentId = body.assignmentId
  if (!positiveId(assignmentId)) throw new HttpError(400, "Choose a valid assignment.")
  await initNotifboxDb()
  const { assignment, actor } = await loadActor(userId, assignmentId as number)
  const action = body.action

  if (action === "thread") {
    if (!canCollaborateOnAssignment(actor)) {
      throw new HttpError(403, "You cannot view this assignment discussion.")
    }
    const comments = canCollaborateOnAssignment(actor)
      ? await query(
        `SELECT c.id, c.assignment_id, c.user_id, c.parent_id, c.body, c.mentions, c.created_at,
                COALESCE(u.display_name, u.email) AS actor_name
         FROM assignment_comments c JOIN users u ON u.id = c.user_id
         WHERE c.assignment_id = $1 ORDER BY c.created_at ASC, c.id ASC`,
        [assignmentId],
      )
      : []
    const notes = actor.role === "admin" || actor.isOwner
      ? await query(
        `SELECT n.id, n.body, n.created_at, n.updated_at, COALESCE(u.display_name, u.email) AS actor_name
         FROM assignment_admin_notes n JOIN users u ON u.id = n.user_id
         WHERE n.assignment_id = $1 ORDER BY n.created_at ASC`,
        [assignmentId],
      )
      : []
    const extensions = canCollaborateOnAssignment(actor)
      ? await query(
        `SELECT * FROM assignment_extension_requests WHERE assignment_id = $1 ORDER BY created_at DESC`,
        [assignmentId],
      )
      : []
    sendJson(res, 200, { comments, notes, extensions, assignment })
    return
  }

  if (!canCollaborateOnAssignment(actor)) {
    throw new HttpError(403, "Only the current assignee or a team admin can collaborate on this assignment.")
  }

  const actorName = await getAssignmentActivityActor(userId)

  if (action === "comment") {
    const text = cleanText(body.body)
    if (text.length < 1) throw new HttpError(400, "Write a comment before sending.")
    if (/\b(password|passwd|credential)s?\b/i.test(text) && /(:|is|=)/i.test(text)) {
      throw new HttpError(400, "Do not share passwords or access credentials in comments.")
    }
    const parentId = body.parentId == null ? null : Number(body.parentId)
    if (parentId != null && !positiveId(parentId)) throw new HttpError(400, "Choose a valid comment to reply to.")
    if (parentId != null) {
      const parent = await query<{ id: number }>(
        `SELECT id FROM assignment_comments WHERE id = $1 AND assignment_id = $2`,
        [parentId, assignmentId],
      )
      if (!parent[0]) throw new HttpError(400, "Choose a valid comment to reply to.")
    }
    const mentions = Array.from(text.matchAll(mentionPattern)).map((match) => match[1])
    const rows = await query<{ id: number }>(
      `INSERT INTO assignment_comments (assignment_id, user_id, parent_id, body, mentions)
       VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [assignmentId, userId, parentId, text, mentions],
    )
    await addActivity(assignmentId as number, userId, actorName, `${actorName} added a comment`)
    const commentId = rows[0].id
    const mentioned = await notifyMentions(assignmentId as number, assignment.team_id, userId, mentions, commentId)
    const recipients = await query<{ user_id: string }>(
      `SELECT user_id FROM team_memberships
       WHERE team_id = $1 AND user_id <> $2 AND (role = 'admin' OR user_id = $3 OR user_id = $4)`,
      [assignment.team_id, userId, assignment.assignee_user_id, process.env.DROPBOX_OWNER_USER_ID?.trim() || null],
    )
    for (const recipient of recipients) {
      if (!mentioned.has(recipient.user_id)) {
        await notifyUser(assignmentId as number, assignment.team_id, recipient.user_id, "assignment.comment",
          "New assignment comment", "A teammate commented on an assignment.", commentId)
      }
    }
    sendJson(res, 200, { id: commentId })
    return
  }

  if (action === "admin-note") {
    if (actor.role !== "admin" && !actor.isOwner) throw new HttpError(403, "Only admins can keep private notes.")
    const text = cleanText(body.body)
    if (!text) throw new HttpError(400, "Write a private note before saving.")
    const rows = await query<{ id: number }>(
      `INSERT INTO assignment_admin_notes (assignment_id, user_id, body) VALUES ($1, $2, $3) RETURNING id`,
      [assignmentId, userId, text],
    )
    sendJson(res, 200, { id: rows[0]?.id ?? null })
    return
  }

  if (action === "submit-review") {
    const category = isAssignmentType(assignment.category) ? assignment.category : "Assignment"
    if (assignment.review_state === "awaiting-review") {
      throw new HttpError(409, "A review request is already active.")
    }
    if (!canSubmitForReview(actor, { progressStage: assignment.progress_stage ?? "", finalStage: getFinalWorkflowStage(category) })) {
      throw new HttpError(400, "Submit for review is available at the final working stage.")
    }
    const updated = await query<{ id: number }>(
      `UPDATE assignments SET review_state = 'awaiting-review', review_revision = review_revision + 1,
          review_submitted_at = NOW(), review_submitted_by = $2, updated_at = NOW()
       WHERE id = $1 AND status = 'ongoing' AND (review_state IS DISTINCT FROM 'awaiting-review')
         AND assignee_user_id = $2
       RETURNING id`,
      [assignmentId, userId],
    )
    if (!updated[0] && (actor.role === "admin" || actor.isOwner)) {
      const adminUpdate = await query<{ id: number }>(
        `UPDATE assignments SET review_state = 'awaiting-review', review_revision = review_revision + 1,
            review_submitted_at = NOW(), review_submitted_by = $2, updated_at = NOW()
         WHERE id = $1 AND status = 'ongoing' AND (review_state IS DISTINCT FROM 'awaiting-review')
         RETURNING id`,
        [assignmentId, userId],
      )
      if (!adminUpdate[0]) throw new HttpError(409, "A review request is already active.")
    } else if (!updated[0]) {
      throw new HttpError(409, "A review request is already active.")
    }
    await addActivity(assignmentId as number, userId, actorName, `${actorName} submitted the assignment for review`)
    await notifyTeamAdmins(assignmentId as number, assignment.team_id, userId, "assignment.review-submitted", "Work submitted for review", "An assignment is awaiting review.")
    await queueAdminEmails(assignmentId as number, assignment.team_id, userId, "review-submitted")
    sendJson(res, 200, { ok: true })
    return
  }

  if (action === "approve-review" || action === "request-revision") {
    if (!canApproveReview(actor)) throw new HttpError(403, "Only team admins can review submitted work.")
    const revision = Number(body.reviewRevision)
    if (!Number.isInteger(revision) || revision !== assignment.review_revision) {
      throw new HttpError(409, "This review is no longer current.")
    }
    if (assignment.review_state !== "awaiting-review") throw new HttpError(409, "There is no active review request.")
    if (action === "approve-review") {
      await query(
        `UPDATE assignments SET status = 'completed', progress = 100, review_state = NULL,
            review_submitted_at = NULL, review_submitted_by = NULL, updated_at = NOW()
         WHERE id = $1 AND review_revision = $2 AND review_state = 'awaiting-review'`,
        [assignmentId, revision],
      )
      await addActivity(assignmentId as number, userId, actorName, `${actorName} approved and completed the assignment`)
      await notifyUser(assignmentId as number, assignment.team_id, assignment.assignee_user_id, "assignment.completed", "Assignment complete", "Your assignment was approved.")
      await queueEmail(assignmentId as number, assignment.team_id, userId, assignment.assignee_user_id, "completed")
    } else {
      const explanation = cleanText(body.explanation)
      if (!explanation) throw new HttpError(400, "Explain the requested revisions.")
      await query(
        `UPDATE assignments SET review_state = 'revision-requested', review_submitted_at = NULL, updated_at = NOW()
         WHERE id = $1 AND review_revision = $2 AND review_state = 'awaiting-review'`,
        [assignmentId, revision],
      )
      await addActivity(assignmentId as number, userId, actorName, `${actorName} requested revisions: ${explanation}`)
      await notifyUser(assignmentId as number, assignment.team_id, assignment.assignee_user_id, "assignment.revision-requested", "Revisions requested", explanation)
      await queueEmail(assignmentId as number, assignment.team_id, userId, assignment.assignee_user_id, "revision-requested")
    }
    sendJson(res, 200, { ok: true })
    return
  }

  if (action === "withdraw-review") {
    if (assignment.assignee_user_id !== userId && actor.role !== "admin" && !actor.isOwner) {
      throw new HttpError(403, "Only the current assignee can withdraw a review request.")
    }
    await query(
      `UPDATE assignments SET review_state = NULL, review_submitted_at = NULL, review_submitted_by = NULL, updated_at = NOW()
       WHERE id = $1 AND review_state = 'awaiting-review'`,
      [assignmentId],
    )
    await addActivity(assignmentId as number, userId, actorName, `${actorName} withdrew the review request`)
    sendJson(res, 200, { ok: true })
    return
  }

  if (action === "block") {
    const reason = typeof body.reason === "string" ? body.reason : ""
    if (!blockedReasons.includes(reason as typeof blockedReasons[number])) throw new HttpError(400, "Choose a blocker reason.")
    const message = cleanText(body.message, 1000) || null
    await query(
      `UPDATE assignments SET blocked = TRUE, blocked_reason = $2, blocked_message = $3, blocked_at = NOW(), blocked_by = $4, updated_at = NOW()
       WHERE id = $1 AND status <> 'completed'`,
      [assignmentId, reason, message, userId],
    )
    await addActivity(assignmentId as number, userId, actorName, `${actorName} flagged the assignment as blocked`)
    await notifyTeamAdmins(assignmentId as number, assignment.team_id, userId, "assignment.blocked", "Assignment blocked", "An assignment was flagged as blocked.")
    await queueAdminEmails(assignmentId as number, assignment.team_id, userId, "blocked")
    sendJson(res, 200, { ok: true })
    return
  }

  if (action === "resolve-block") {
    if (actor.role !== "admin" && !actor.isOwner) throw new HttpError(403, "Only team admins can resolve blockers.")
    await query(
      `UPDATE assignments SET blocked = FALSE, blocked_reason = NULL, blocked_message = NULL, blocked_at = NULL, blocked_by = NULL, updated_at = NOW()
       WHERE id = $1`,
      [assignmentId],
    )
    await addActivity(assignmentId as number, userId, actorName, `${actorName} resolved the blocker`)
    await notifyUser(assignmentId as number, assignment.team_id, assignment.assignee_user_id, "assignment.blocker-resolved", "Blocker resolved", "An admin resolved the blocker on your assignment.")
    sendJson(res, 200, { ok: true })
    return
  }

  if (action === "request-extension") {
    if (!canRequestExtension(actor)) throw new HttpError(403, "You cannot request a deadline extension for this assignment.")
    const dueDate = typeof body.dueDate === "string" ? body.dueDate : ""
    const dueTime = body.dueTime == null || body.dueTime === "" ? null : String(body.dueTime)
    const reason = cleanText(body.reason, 1000)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dueDate) || !reason) throw new HttpError(400, "Provide a new deadline and a reason.")
    try {
      await query(
        `INSERT INTO assignment_extension_requests (assignment_id, requested_by, requested_due_date, requested_due_time, reason)
         VALUES ($1, $2, $3::date, $4::time, $5)`,
        [assignmentId, userId, dueDate, dueTime, reason],
      )
    } catch {
      throw new HttpError(409, "A deadline extension request is already pending.")
    }
    await addActivity(assignmentId as number, userId, actorName, `${actorName} requested a deadline extension`)
    await notifyTeamAdmins(assignmentId as number, assignment.team_id, userId, "assignment.extension-requested", "Deadline extension requested", reason)
    await queueAdminEmails(assignmentId as number, assignment.team_id, userId, "extension-requested")
    sendJson(res, 200, { ok: true })
    return
  }

  if (action === "decide-extension") {
    if (actor.role !== "admin" && !actor.isOwner) throw new HttpError(403, "Only team admins can decide extension requests.")
    const requestId = Number(body.requestId)
    const decision = body.decision === "approved" || body.decision === "rejected" ? body.decision : null
    if (!positiveId(requestId) || !decision) throw new HttpError(400, "Choose a valid extension decision.")
    const pending = await query<{ requested_due_date: string; requested_due_time: string | null; requested_by: string }>(
      `UPDATE assignment_extension_requests
       SET status = $3, decided_by = $4, decision_note = $5, decided_at = NOW()
       WHERE id = $1 AND assignment_id = $2 AND status = 'pending'
       RETURNING requested_due_date, requested_due_time, requested_by`,
      [requestId, assignmentId, decision, userId, cleanText(body.note, 1000) || null],
    )
    if (!pending[0]) throw new HttpError(409, "That extension request is no longer pending.")
    if (decision === "approved") {
      await query(
        `UPDATE assignments SET due_date = $2::date, due_time = $3::time, updated_at = NOW() WHERE id = $1`,
        [assignmentId, pending[0].requested_due_date, pending[0].requested_due_time],
      )
      await refreshDeadlineReminderClock()
    }
    await addActivity(assignmentId as number, userId, actorName, `${actorName} ${decision} the deadline extension`)
    await notifyUser(assignmentId as number, assignment.team_id, pending[0].requested_by, `assignment.extension-${decision}`, `Extension ${decision}`, `Your deadline extension was ${decision}.`)
    await queueEmail(assignmentId as number, assignment.team_id, userId, pending[0].requested_by, decision === "approved" ? "extension-approved" : "extension-rejected")
    sendJson(res, 200, { ok: true })
    return
  }

  throw new HttpError(400, "Choose a valid collaboration action.")
}
