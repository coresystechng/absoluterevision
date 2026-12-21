import { format, parseISO } from "date-fns"

import { bearerFetch, notificationsChangedEvent } from "@/api/notifications"
import { requestNotificationPushFlush } from "@/api/notification-push"
import { initDb, query } from "@/lib/db"
import { toDateInputValue, toIsoDateTime, toTimeInputValue } from "@/lib/date-values"
import {
  getAssignmentProgress,
  getAssignmentProgressLabel,
  getAssignmentStatusLabel,
  normalizeAssignmentStatus,
} from "@/lib/assignment-status"
import { normalizeAssignmentType } from "@/lib/assignment-types"
import {
  getInitialWorkflowStage,
  isWorkflowStageForType,
} from "@/lib/assignment-workflows"
import type {
  Assignment,
  AssignmentActivity,
  AssignmentActivityAction,
  AssignmentInput,
  AssignmentProgressStage,
  AssignmentPriority,
  AssignmentStatus,
  AssignmentType,
  TeamRole,
} from "@/types"

type AssignmentRow = {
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
  priority: AssignmentPriority
  status: string
  progress_stage: string | null
  due_date: Date | string | null
  due_time: Date | string | null
  progress: number
  notes: string | null
  review_state?: string | null
  review_revision?: number | null
  blocked?: boolean | null
  blocked_reason?: string | null
  blocked_message?: string | null
  created_at: Date | string
  updated_at: Date | string
}

type AssignmentActivityRow = {
  id: number
  assignment_id: number
  user_id: string
  actor_name: string
  action: string
  message: string
  created_at: Date | string
}

type NormalizedAssignmentInput = {
  teamId: number | null
  assigneeUserId: string | null
  title: string
  category: AssignmentType
  priority: AssignmentPriority
  status: AssignmentStatus
  progressStage: AssignmentProgressStage
  dueDate: string | null
  dueTime: string | null
  progress: number
  notes: string | null
}

function normalizeTeamRole(role: string): TeamRole {
  return role === "admin" ? "admin" : "member"
}

function getDisplayName(displayName: string | null, email: string | null) {
  return displayName?.trim() || email || null
}

function mapAssignment(row: AssignmentRow): Assignment {
  const status = normalizeAssignmentStatus(row.status)
  const category = normalizeAssignmentType(row.category)
  const progressStage = row.progress_stage ?? row.status

  return {
    id: row.id,
    trackingCode: row.tracking_code,
    userId: row.user_id,
    teamId: row.team_id,
    teamName: row.team_name,
    currentUserRole: normalizeTeamRole(row.current_user_role),
    assigneeUserId: row.assignee_user_id,
    assigneeName: getDisplayName(row.assignee_display_name, row.assignee_email),
    assigneeEmail: row.assignee_email,
    title: row.title,
    category,
    priority: row.priority,
    status,
    progressStage,
    dueDate: toDateInputValue(row.due_date),
    dueTime: toTimeInputValue(row.due_time),
    progress: getAssignmentProgress(status, progressStage, category, row.progress),
    notes: row.notes,
    reviewState: row.review_state === "awaiting-review" || row.review_state === "revision-requested" ? row.review_state : null,
    reviewRevision: Number(row.review_revision ?? 0),
    blocked: Boolean(row.blocked),
    blockedReason: row.blocked_reason ?? null,
    blockedMessage: row.blocked_message ?? null,
    createdAt: toIsoDateTime(row.created_at),
    updatedAt: toIsoDateTime(row.updated_at),
  }
}

function normalizeActivityAction(action: string): AssignmentActivityAction {
  return action === "created" ? "created" : "updated"
}

function mapActivity(row: AssignmentActivityRow): AssignmentActivity {
  return {
    id: row.id,
    assignmentId: row.assignment_id,
    userId: row.user_id,
    actorName: row.actor_name,
    action: normalizeActivityAction(row.action),
    message: row.message,
    createdAt: toIsoDateTime(row.created_at),
  }
}

function normalizeInput(
  input: AssignmentInput,
  sourceType?: AssignmentType,
): NormalizedAssignmentInput {
  const status = normalizeAssignmentStatus(input.status ?? "not-started")
  const category = normalizeAssignmentType(input.category)
  const progressStage = normalizeInputProgressStage(
    category,
    status,
    input.progressStage,
    sourceType,
  )
  const progress = getAssignmentProgress(status, progressStage, category)

  return {
    teamId: Number.isInteger(input.teamId) ? input.teamId ?? null : null,
    assigneeUserId: input.assigneeUserId?.trim() || null,
    title: input.title.trim(),
    category,
    priority: input.priority ?? "medium",
    status,
    progressStage,
    dueDate: input.dueDate || null,
    dueTime: input.dueTime || null,
    progress,
    notes: input.notes?.trim() || null,
  }
}

function normalizeInputProgressStage(
  assignmentType: AssignmentType,
  status: AssignmentStatus,
  progressStage?: AssignmentProgressStage,
  sourceType?: AssignmentType,
) {
  if (status === "not-started") {
    return getInitialWorkflowStage(assignmentType)
  }

  if (isWorkflowStageForType(assignmentType, progressStage)) {
    return progressStage
  }

  if (sourceType && sourceType === assignmentType && progressStage) {
    return progressStage
  }

  return progressStage || getInitialWorkflowStage(assignmentType)
}

function normalizeActorName(actorName?: string | null) {
  return actorName?.trim() || "Someone"
}

function refreshNotifications(assignmentId: number) {
  if (typeof window === "undefined") return
  window.dispatchEvent(new Event(notificationsChangedEvent))
  requestNotificationPushFlush(assignmentId)
}

function refreshNotificationsOnWorkflowChange(
  previous: Assignment,
  status: AssignmentStatus,
  progressStage: AssignmentProgressStage,
) {
  if (previous.status !== status || previous.progressStage !== progressStage) {
    refreshNotifications(previous.id)
  }
}

type AssignmentWorkflowUpdate = { status: AssignmentStatus; progressStage: AssignmentProgressStage; progress: number }
type AssignmentEdit = ReturnType<typeof normalizeInput> & { teamId: number; assigneeUserId: string }

async function writeAssignment(update:
  | { mode: "create"; values: AssignmentEdit }
  | { mode: "edit"; id: number; values: AssignmentEdit }
  | { mode: "status" | "progress"; id: number; values: AssignmentWorkflowUpdate }
  | { mode: "assignee-progress"; id: number; values: { progressStage: AssignmentProgressStage } }
  | { mode: "delete"; id: number }
  | { mode: "delete-all"; teamId?: number },
): Promise<number | null> {
  const response = await bearerFetch("/api/notifications?view=assignment-update", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(update),
  })
  const result = await response.json().catch(() => null)
  if (!response.ok) {
    throw new Error(typeof result?.error === "string" ? result.error : "Could not update the assignment.")
  }
  if (result?.id === null) return null
  if (Number.isSafeInteger(result?.id) && result.id > 0 && (!("id" in update) || result.id === update.id)) return result.id
  throw new Error("The server returned an invalid assignment update response.")
}

function priorityLabel(priority: AssignmentPriority) {
  if (priority === "high") {
    return "High"
  }
  if (priority === "medium") {
    return "Medium"
  }
  return "Low"
}

function quoted(value: string) {
  return `"${value}"`
}

function formatDeadline(assignment: Pick<Assignment, "dueDate" | "dueTime">) {
  if (!assignment.dueDate) {
    return "No deadline"
  }

  const due = parseISO(`${assignment.dueDate}T${assignment.dueTime ?? "00:00"}`)
  return assignment.dueTime
    ? format(due, "MMM d, yyyy h:mm a")
    : format(due, "MMM d, yyyy")
}

function formatAssignee(assignment: Pick<Assignment, "assigneeName" | "assigneeEmail">) {
  return assignment.assigneeName || assignment.assigneeEmail || "Unassigned"
}

function buildActivityMessages(
  actorName: string | null | undefined,
  previous: Assignment,
  next: Assignment,
) {
  const actor = normalizeActorName(actorName)
  const messages: string[] = []

  if (previous.title !== next.title) {
    messages.push(
      `${actor} updated the title of the assignment from ${quoted(previous.title)} to ${quoted(next.title)}`,
    )
  }

  if (previous.teamId !== next.teamId) {
    messages.push(
      `${actor} moved the assignment from ${previous.teamName} to ${next.teamName}`,
    )
  }

  if (previous.assigneeUserId !== next.assigneeUserId) {
    messages.push(
      `${actor} reassigned the assignment from ${formatAssignee(previous)} to ${formatAssignee(next)}`,
    )
  }

  if (previous.category !== next.category) {
    messages.push(
      `${actor} updated the assignment type from ${previous.category ?? "Not set"} to ${next.category ?? "Not set"}`,
    )
  }

  if (previous.priority !== next.priority) {
    messages.push(
      `${actor} updated the priority of the assignment from ${priorityLabel(previous.priority)} to ${priorityLabel(next.priority)}`,
    )
  }

  if (previous.status !== next.status) {
    messages.push(
      `${actor} updated the status of the assignment from ${getAssignmentStatusLabel(previous.status)} to ${getAssignmentStatusLabel(next.status)}`,
    )
  }

  if (previous.progressStage !== next.progressStage) {
    const previousType = normalizeAssignmentType(previous.category)
    const nextType = normalizeAssignmentType(next.category)
    messages.push(
      `${actor} updated the progress of the assignment from ${getAssignmentProgressLabel(previous.progressStage, previousType)} to ${getAssignmentProgressLabel(next.progressStage, nextType)}`,
    )
  }

  if (previous.dueDate !== next.dueDate || previous.dueTime !== next.dueTime) {
    messages.push(
      `${actor} updated the deadline of the assignment from ${formatDeadline(previous)} to ${formatDeadline(next)}`,
    )
  }

  if (previous.notes !== next.notes) {
    messages.push(`${actor} updated the assignment notes`)
  }

  return messages
}

function assignmentSelect(whereClause: string) {
  return `
    SELECT
      a.*,
      t.name AS team_name,
      tm.role AS current_user_role,
      assignee.email AS assignee_email,
      assignee.display_name AS assignee_display_name
    FROM assignments a
    JOIN teams t ON t.id = a.team_id
    JOIN team_memberships tm
      ON tm.team_id = a.team_id
    LEFT JOIN users assignee
      ON assignee.id = a.assignee_user_id
    WHERE ${whereClause}
  `
}

async function addActivities(
  userId: string,
  assignmentId: number,
  actorName: string | null | undefined,
  messages: string[],
  action: AssignmentActivityAction = "updated",
) {
  for (const message of messages) {
    await query(
      `INSERT INTO assignment_activities
        (assignment_id, user_id, actor_name, action, message)
       VALUES ($1, $2, $3, $4, $5)`,
      [assignmentId, userId, normalizeActorName(actorName), action, message],
    )
  }
}

async function getFirstAdminTeamId(userId: string) {
  const rows = await query<{ team_id: number }>(
    `SELECT team_id
     FROM team_memberships
     WHERE user_id = $1
       AND role = 'admin'
     ORDER BY created_at ASC
     LIMIT 1`,
    [userId],
  )

  return rows[0]?.team_id ?? null
}

async function requireAdminTeam(userId: string, teamId: number) {
  const rows = await query<{ id: number }>(
    `SELECT id
     FROM team_memberships
     WHERE team_id = $1
       AND user_id = $2
       AND role = 'admin'
     LIMIT 1`,
    [teamId, userId],
  )

  if (!rows[0]) {
    throw new Error("Only team admins can manage assignments for this team.")
  }
}

async function requireTeamMember(teamId: number, memberUserId: string) {
  const rows = await query<{ id: number }>(
    `SELECT id
     FROM team_memberships
     WHERE team_id = $1
       AND user_id = $2
     LIMIT 1`,
    [teamId, memberUserId],
  )

  if (!rows[0]) {
    throw new Error("Assignments can only be assigned to members of the selected team.")
  }
}

async function getAdminAssignmentRow(userId: string, id: number) {
  const rows = await query<AssignmentRow>(
    `${assignmentSelect(`
      tm.user_id = $1
      AND tm.role = 'admin'
      AND a.id = $2
    `)}
     LIMIT 1`,
    [userId, id],
  )

  return rows[0] ?? null
}

async function readAssignments(body: Record<string, unknown>) {
  const response = await bearerFetch("/api/notifications?view=assignment-read", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })
  const result = await response.json().catch(() => null) as {
    error?: string
    assignments?: AssignmentRow[]
    assignment?: AssignmentRow | null
    activities?: AssignmentActivityRow[]
  } | null
  if (!response.ok) {
    throw new Error(typeof result?.error === "string" ? result.error : "Could not load assignments.")
  }
  return result
}

export async function getAll(userId: string, teamId?: number | null) {
  try {
    void userId
    const result = await readAssignments({ action: "list", teamId: teamId ?? null })
    return Array.isArray(result?.assignments) ? result.assignments.map(mapAssignment) : []
  } catch (error) {
    console.error("Failed to fetch assignments", error)
    throw error
  }
}

export async function getById(userId: string, id: number) {
  try {
    void userId
    const result = await readAssignments({ action: "get", id })
    return result?.assignment ? mapAssignment(result.assignment) : null
  } catch (error) {
    console.error("Failed to fetch assignment", error)
    throw error
  }
}

export async function getActivities(userId: string, assignmentId: number) {
  try {
    void userId
    const result = await readAssignments({ action: "activities", id: assignmentId })
    return Array.isArray(result?.activities) ? result.activities.map(mapActivity) : []
  } catch (error) {
    console.error("Failed to fetch assignment activity", error)
    throw error
  }
}

export async function create(userId: string, input: AssignmentInput, actorName?: string | null) {
  try {
    await initDb()
    const data = normalizeInput(input)
    const teamId = data.teamId ?? (await getFirstAdminTeamId(userId))
    if (!teamId) {
      throw new Error("Create a team before adding assignments.")
    }

    await requireAdminTeam(userId, teamId)
    const assigneeUserId = data.assigneeUserId ?? userId
    await requireTeamMember(teamId, assigneeUserId)

    const id = await writeAssignment({ mode: "create", values: { ...data, teamId, assigneeUserId } })
    if (id === null) throw new Error("Assignment could not be created.")
    refreshNotifications(id)
    const assignment = await getById(userId, id)
    if (!assignment) {
      throw new Error("Assignment could not be loaded.")
    }
    await addActivities(
      userId,
      assignment.id,
      actorName,
      [`${normalizeActorName(actorName)} created the assignment for ${formatAssignee(assignment)}`],
      "created",
    )
    return assignment
  } catch (error) {
    console.error("Failed to create assignment", error)
    throw error
  }
}

export async function update(userId: string, id: number, input: AssignmentInput, actorName?: string | null) {
  try {
    await initDb()
    const current = await getAdminAssignmentRow(userId, id)
    if (!current) {
      return null
    }

    const previous = mapAssignment(current)
    const data = normalizeInput(input, normalizeAssignmentType(previous.category))
    const teamId = data.teamId ?? current.team_id
    await requireAdminTeam(userId, teamId)
    const assigneeUserId = data.assigneeUserId ?? current.assignee_user_id
    await requireTeamMember(teamId, assigneeUserId)

    if (await writeAssignment({ mode: "edit", id, values: { ...data, teamId, assigneeUserId } }) === null) {
      return null
    }

    refreshNotifications(id)
    const updated = await getById(userId, id)
    if (!updated) {
      return null
    }
    await addActivities(userId, id, actorName, buildActivityMessages(actorName, previous, updated))
    return updated
  } catch (error) {
    console.error("Failed to update assignment", error)
    throw error
  }
}

export async function updateStatus(
  userId: string,
  id: number,
  status: AssignmentStatus,
  actorName?: string | null,
) {
  try {
    await initDb()
    const current = await getAdminAssignmentRow(userId, id)
    if (!current) {
      return null
    }

    const previous = mapAssignment(current)
    const assignmentType = normalizeAssignmentType(previous.category)
    const nextStatus = normalizeAssignmentStatus(status)
    const progressStage = normalizeInputProgressStage(
      assignmentType,
      nextStatus,
      current.progress_stage ?? current.status,
    )
    const progress = getAssignmentProgress(nextStatus, progressStage, assignmentType, current.progress)
    if (await writeAssignment({ mode: "status", id, values: { status: nextStatus, progressStage, progress } }) === null) {
      return null
    }

    refreshNotificationsOnWorkflowChange(previous, nextStatus, progressStage)
    const updated = await getById(userId, id)
    if (!updated) {
      return null
    }
    await addActivities(userId, id, actorName, buildActivityMessages(actorName, previous, updated))
    return updated
  } catch (error) {
    console.error("Failed to update assignment status", error)
    throw error
  }
}

export async function updateProgressStage(
  userId: string,
  id: number,
  progressStage: AssignmentProgressStage,
  actorName?: string | null,
) {
  try {
    await initDb()
    const previous = await getById(userId, id)
    if (!previous) {
      return null
    }

    const assignmentType = normalizeAssignmentType(previous.category)
    if (previous.status === "completed") {
      throw new Error("Completed assignments stay locked until they are reopened.")
    }
    if (!isWorkflowStageForType(assignmentType, progressStage)) {
      throw new Error("Choose a progress stage for this assignment type.")
    }
    const nextProgressStage = progressStage
    const status: AssignmentStatus = "ongoing"
    const progress = getAssignmentProgress(status, nextProgressStage, assignmentType)
    const canAdmin = previous.currentUserRole === "admin"
    if (await writeAssignment(canAdmin
      ? { mode: "progress", id, values: { status, progressStage: nextProgressStage, progress } }
      : { mode: "assignee-progress", id, values: { progressStage: nextProgressStage } }) === null) {
      return null
    }

    refreshNotificationsOnWorkflowChange(previous, status, nextProgressStage)
    const updated = await getById(userId, id)
    if (!updated) {
      return null
    }
    if (canAdmin) {
      await addActivities(userId, id, actorName, buildActivityMessages(actorName, previous, updated))
    }
    return updated
  } catch (error) {
    console.error("Failed to update assignment progress stage", error)
    throw error
  }
}

export async function remove(userId: string, id: number) {
  try {
    await initDb()
    const current = await getAdminAssignmentRow(userId, id)
    if (!current) {
      return
    }

    await writeAssignment({ mode: "delete", id })
  } catch (error) {
    console.error("Failed to delete assignment", error)
    throw error
  }
}

export async function removeAll(userId: string, teamId?: number | null) {
  try {
    await initDb()
    if (teamId) {
      await requireAdminTeam(userId, teamId)
    }
    await writeAssignment({ mode: "delete-all", teamId: teamId || undefined })
  } catch (error) {
    console.error("Failed to delete assignments", error)
    throw error
  }
}
