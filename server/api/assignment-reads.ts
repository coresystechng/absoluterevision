import { canViewAssignmentActivity, canViewSensitiveAssignmentDetails } from "../../shared/permissions.js"
import { initFilesDb, query } from "./db.js"
import { HttpError } from "./http.js"
import { actorIsOwner, permissionActor } from "./permissions.js"

type AssignmentReadRow = {
  id: number
  tracking_code: string
  user_id: string
  team_id: number
  team_name: string
  current_user_role: string
  assignee_user_id: string
  assignee_email: string | null
  assignee_display_name: string | null
  title: string
  category: string | null
  priority: string
  status: string
  progress_stage: string | null
  due_date: Date | string | null
  due_time: Date | string | null
  progress: number
  notes: string | null
  review_state: string | null
  review_revision: number
  blocked: boolean
  blocked_reason: string | null
  blocked_message: string | null
  created_at: Date | string
  updated_at: Date | string
}

function assignmentSelect(whereClause: string) {
  return `
    SELECT
      a.id, a.tracking_code, a.user_id, a.team_id, t.name AS team_name,
      COALESCE(tm.role, CASE WHEN $3::boolean THEN 'admin' ELSE 'member' END) AS current_user_role,
      a.assignee_user_id, assignee.email AS assignee_email, assignee.display_name AS assignee_display_name,
      a.title, a.category, a.priority, a.status, a.progress_stage, a.due_date, a.due_time, a.progress,
      a.notes, a.review_state, a.review_revision, a.blocked, a.blocked_reason, a.blocked_message,
      a.created_at, a.updated_at
    FROM assignments a
    JOIN teams t ON t.id = a.team_id
    LEFT JOIN team_memberships tm ON tm.team_id = a.team_id AND tm.user_id = $1
    LEFT JOIN users assignee ON assignee.id = a.assignee_user_id
    WHERE ${whereClause}
  `
}

function redact(row: AssignmentReadRow, userId: string) {
  const actor = permissionActor({
    userId,
    role: row.current_user_role === "admin" ? "admin" : "member",
    assigneeUserId: row.assignee_user_id,
    status: row.status,
    reviewState: row.review_state,
  })
  const sensitive = canViewSensitiveAssignmentDetails(actor)
  return {
    ...row,
    tracking_code: sensitive || actor.role === "admin" || actor.isOwner ? row.tracking_code : "",
    notes: sensitive ? row.notes : null,
    blocked_message: sensitive ? row.blocked_message : null,
  }
}

export async function listAssignmentsForUser(userId: string, teamId: number | null) {
  await initFilesDb()
  const rows = await query<AssignmentReadRow>(
    `${assignmentSelect(`
      (tm.user_id = $1 OR $3::boolean)
      AND ($2::integer IS NULL OR a.team_id = $2::integer)
    `)}
     ORDER BY
       CASE a.priority WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END,
       a.due_date ASC NULLS LAST,
       a.created_at DESC`,
    [userId, teamId, actorIsOwner(userId)],
  )
  return rows.map((row) => redact(row, userId))
}

export async function getAssignmentForUser(userId: string, assignmentId: number) {
  await initFilesDb()
  const rows = await query<AssignmentReadRow>(
    `${assignmentSelect(`
      a.id = $2
      AND (tm.user_id = $1 OR $3::boolean)
    `)}
     LIMIT 1`,
    [userId, assignmentId, actorIsOwner(userId)],
  )
  return rows[0] ? redact(rows[0], userId) : null
}

export async function listAssignmentActivities(userId: string, assignmentId: number) {
  const assignment = await getAssignmentForUser(userId, assignmentId)
  if (!assignment) throw new HttpError(404, "Assignment not found.")
  const actor = permissionActor({
    userId,
    role: assignment.current_user_role === "admin" ? "admin" : "member",
    assigneeUserId: assignment.assignee_user_id,
    status: assignment.status,
    reviewState: assignment.review_state,
  })
  if (!canViewAssignmentActivity(actor)) return []
  return query(
    `SELECT a.id, a.assignment_id, a.user_id, a.action, a.created_at,
            CASE WHEN a.actor_name = 'Owner' THEN COALESCE(actor.name, 'Someone') ELSE a.actor_name END AS actor_name,
            CASE WHEN a.actor_name = 'Owner' AND a.message LIKE 'Owner %'
                 THEN COALESCE(actor.name, 'Someone') || SUBSTRING(a.message FROM 6)
                 ELSE a.message END AS message
     FROM assignment_activities a
     LEFT JOIN LATERAL (
       SELECT COALESCE(NULLIF(TRIM(display_name), ''), email) AS name FROM users WHERE id = a.user_id
     ) actor ON a.actor_name = 'Owner'
     WHERE a.assignment_id = $1
     ORDER BY a.created_at ASC, a.id ASC`,
    [assignmentId],
  )
}
