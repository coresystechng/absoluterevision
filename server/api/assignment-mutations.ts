import {
  assignmentWorkflows,
  getFinalWorkflowStage,
  getInitialWorkflowStage,
  isAssignmentType,
  isWorkflowStageForType,
  workflowProgressMap,
  type AssignmentType,
} from "../../shared/assignment-workflows.js"
import { refreshDeadlineReminderClock } from "./deadline-reminder-clock.js"
import { authorizeAssignmentNotifications } from "./assignment-status-notifications.js"
import { initFilesDb, query } from "./db.js"
import { getActorName, getHeader, getRequestOrigin, HttpError, readJsonBody, requireMethod, sendJson, type ApiRequest, type ApiResponse } from "./http.js"
import { initNotifboxDb } from "./notifications.js"
import { actorIsOwner, configuredOwnerUserId } from "./permissions.js"

const statuses = ["not-started", "ongoing", "completed"]
const priorities = ["low", "medium", "high"]
const workflows = JSON.stringify(workflowProgressMap())
const progressKeys = new Set(["progressStage"])

function positiveId(value: unknown) {
  return typeof value === "number" && Number.isInteger(value) && value > 0 && value <= 2147483647
}

function text(value: unknown) {
  return typeof value === "string" && !value.includes("\u0000")
}

function validDate(value: unknown) {
  if (value === null) return true
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000-")) return false
  const timestamp = Date.parse(value)
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === value
}

function workflowValues(values: Record<string, unknown>) {
  const { status, progressStage } = values
  if (typeof status !== "string" || !statuses.includes(status)
    || typeof progressStage !== "string" || !progressStage.trim() || progressStage.includes("\u0000")) {
    throw new HttpError(400, "Choose a valid assignment status and progress stage.")
  }
  return { status, progressStage }
}

function firstStages() {
  return JSON.stringify(Object.fromEntries(assignmentTypeValuesSafe().map((category) => [category, getInitialWorkflowStage(category)])))
}

function assignmentTypeValuesSafe() {
  return Object.keys(assignmentWorkflows) as AssignmentType[]
}

function detailValues(values: Record<string, unknown>) {
  const { teamId, assigneeUserId, title, category, priority, dueDate, dueTime, notes } = values
  const { status, progressStage } = workflowValues(values)
  if (!positiveId(teamId) || typeof assigneeUserId !== "string" || !assigneeUserId || !text(assigneeUserId)
    || typeof title !== "string" || !title.trim() || !text(title) || !isAssignmentType(category)
    || typeof priority !== "string" || !priorities.includes(priority)
    || !validDate(dueDate) || (dueTime !== null && (typeof dueTime !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(dueTime)))
    || (notes !== null && !text(notes))) {
    throw new HttpError(400, "Check the assignment details and try again.")
  }
  if (status !== "not-started" && !isWorkflowStageForType(category, progressStage)
    && !(typeof values.allowLegacyStage === "boolean" && values.allowLegacyStage)) {
    throw new HttpError(400, "Choose a progress stage for this assignment type.")
  }
  const stage = status === "not-started" ? getInitialWorkflowStage(category) : progressStage
  const progress = status === "not-started"
    ? 0
    : status === "completed"
      ? 100
      : assignmentWorkflows[category].find((item) => item.value === stage)?.progress
  if (status === "ongoing" && progress == null) {
    throw new HttpError(400, "Choose a progress stage for this assignment type.")
  }
  return [teamId, assigneeUserId, title.trim(), category, priority, status, stage, dueDate, dueTime, progress ?? 100, notes]
}

function ownerFlag(userId: string) {
  return actorIsOwner(userId)
}

function lockAssignment(idParameter: "$2" | "$13", ownerParameter: "$8" | "$14") {
  return `SELECT a.id, a.team_id, a.category, a.status, a.progress_stage, a.progress, a.assignee_user_id,
      a.review_state, a.review_revision
  FROM public.assignments a
  LEFT JOIN public.team_memberships actor ON actor.team_id = a.team_id AND actor.user_id = $1
  WHERE a.id = ${idParameter}
    AND (actor.role = 'admin' OR ${ownerParameter}::boolean)
  FOR UPDATE OF a`
}

function lockAssignmentProgress(idParameter: "$2") {
  return `SELECT a.id, a.team_id, a.category, a.status, a.progress_stage, a.progress, a.assignee_user_id,
      a.review_state, a.review_revision
  FROM public.assignments a
  JOIN public.team_memberships actor ON actor.team_id = a.team_id AND actor.user_id = $1
  WHERE a.id = ${idParameter}
    AND (actor.role = 'admin' OR a.assignee_user_id = $1 OR $6::boolean)
  FOR UPDATE OF a FOR SHARE OF actor`
}

function lockDestination(ownerParameter: "$13" | "$14") {
  return `SELECT COALESCE(actor.team_id, destination.id) AS team_id
  FROM public.teams destination
  LEFT JOIN public.team_memberships actor ON actor.team_id = destination.id AND actor.user_id = $1
  JOIN public.team_memberships assignee ON assignee.team_id = destination.id AND assignee.user_id = $3
  WHERE destination.id = $2
    AND (actor.role = 'admin' OR ${ownerParameter}::boolean)
  FOR SHARE OF destination, assignee`
}

const authorizeNotification = authorizeAssignmentNotifications("$1")

async function editAssignment(userId: string, id: number, values: unknown[], input: Record<string, unknown>) {
  const current = await query<{ category: string | null; status: string; progress_stage: string; progress: number }>(
    `SELECT category, status, progress_stage, progress FROM public.assignments a
     LEFT JOIN public.team_memberships actor ON actor.team_id = a.team_id AND actor.user_id = $1
     WHERE a.id = $2 AND (actor.role = 'admin' OR $3::boolean)`,
    [userId, id, ownerFlag(userId)],
  )
  const row = current[0]
  if (!row) return []
  const category = input.category
  const status = input.status
  const progressStage = String(input.progressStage)
  if (!isAssignmentType(category) || typeof status !== "string") {
    throw new HttpError(400, "Check the assignment details and try again.")
  }
  const categoryChanged = row.category !== category
  const keepingLegacy = !categoryChanged && progressStage === row.progress_stage && !isWorkflowStageForType(category, progressStage)
  if (status !== "not-started" && !isWorkflowStageForType(category, progressStage) && !keepingLegacy) {
    throw new HttpError(400, categoryChanged
      ? "Choose a progress stage for the new assignment type."
      : "Choose a progress stage for this assignment type.")
  }
  const nextStage = status === "not-started" ? getInitialWorkflowStage(category) : progressStage
  const nextProgress = status === "not-started"
    ? 0
    : status === "completed"
      ? 100
      : isWorkflowStageForType(category, nextStage)
        ? assignmentWorkflows[category].find((item) => item.value === nextStage)!.progress
        : row.progress
  const nextValues = [...values]
  nextValues[6] = nextStage
  nextValues[9] = nextProgress

  return query<{ id: number }>(`WITH current_assignment AS MATERIALIZED (${lockAssignment("$13", "$14")}),
    destination AS MATERIALIZED (${lockDestination("$14")}),
    authorized AS MATERIALIZED (
      SELECT a.id, ${authorizeNotification} AS notification_permission
      FROM current_assignment a CROSS JOIN destination
    )
    UPDATE public.assignments a SET team_id = $2, assignee_user_id = $3, title = $4, category = $5,
      priority = $6, status = $7, progress_stage = $8, due_date = $9, due_time = $10,
      progress = $11, notes = $12, updated_at = now(),
      review_state = CASE WHEN $3 IS DISTINCT FROM a.assignee_user_id OR $7 = 'completed' OR $7 = 'not-started' THEN NULL ELSE a.review_state END,
      review_submitted_at = CASE WHEN $3 IS DISTINCT FROM a.assignee_user_id OR $7 = 'completed' OR $7 = 'not-started' THEN NULL ELSE a.review_submitted_at END,
      review_submitted_by = CASE WHEN $3 IS DISTINCT FROM a.assignee_user_id OR $7 = 'completed' OR $7 = 'not-started' THEN NULL ELSE a.review_submitted_by END
    FROM authorized WHERE a.id = authorized.id AND authorized.notification_permission
    RETURNING a.id`, [userId, ...nextValues, id, ownerFlag(userId)])
}

async function createAssignment(userId: string, values: unknown[]) {
  return query<{ id: number }>(`WITH destination AS MATERIALIZED (${lockDestination("$13")})
    INSERT INTO public.assignments (user_id, team_id, assignee_user_id, title, category, priority,
      status, progress_stage, due_date, due_time, progress, notes)
    SELECT $1, destination.team_id, $3, $4, $5, $6, $7, $8, $9::date, $10::time, $11::int, $12
    FROM destination WHERE ${authorizeNotification}
    RETURNING id`, [userId, ...values, ownerFlag(userId)])
}

async function updateWorkflow(userId: string, id: number, mode: string, values: Record<string, unknown>) {
  const { status, progressStage } = workflowValues(values)
  if (mode === "progress" && status !== "ongoing") throw new HttpError(400, "An assignment in progress must be ongoing.")
  return query<{ id: number }>(`WITH current_assignment AS MATERIALIZED (${lockAssignment("$2", "$8")}),
    chosen AS (
      SELECT id, category, status AS current_status, progress_stage AS current_stage, progress AS current_progress,
        CASE
          WHEN $4 = 'progress' AND status = 'completed' THEN NULL
          WHEN $4 = 'progress' THEN $5
          WHEN $3 = 'not-started' THEN COALESCE($6::jsonb ->> category, current_assignment.progress_stage)
          WHEN $3 = 'completed' THEN progress_stage
          WHEN $3 = 'ongoing' AND status = 'not-started' THEN CASE
            WHEN ($7::jsonb -> category) ? progress_stage THEN progress_stage
            ELSE COALESCE($6::jsonb ->> category, progress_stage)
          END
          WHEN $3 = 'ongoing' THEN progress_stage
          ELSE progress_stage
        END AS stage
      FROM current_assignment
    ), authorized AS MATERIALIZED (
      SELECT id, stage, current_status, current_progress,
        CASE
          WHEN $3 = 'not-started' THEN 0
          WHEN $3 = 'completed' THEN 100
          WHEN ($7::jsonb -> category) ? stage THEN ($7::jsonb -> category ->> stage)::integer
          WHEN $4 = 'status' AND stage = current_stage THEN current_progress
          ELSE NULL
        END AS stage_progress,
        ${authorizeNotification} AS notification_permission
      FROM chosen
      WHERE stage IS NOT NULL
        AND (
          ($4 = 'progress' AND ($7::jsonb -> category) ? stage)
          OR ($4 = 'status' AND (
            $3 = 'not-started'
            OR $3 = 'completed'
            OR ($7::jsonb -> category) ? stage
            OR stage = current_stage
          ))
        )
    )
    UPDATE public.assignments a SET status = $3, progress_stage = authorized.stage,
      progress = authorized.stage_progress,
      updated_at = now(),
      review_state = CASE
        WHEN $3 IN ('completed', 'not-started') THEN NULL
        WHEN $4 = 'progress' AND a.review_state = 'awaiting-review' THEN NULL
        ELSE a.review_state
      END,
      review_submitted_at = CASE WHEN $3 IN ('completed', 'not-started') OR ($4 = 'progress' AND a.review_state = 'awaiting-review') THEN NULL ELSE a.review_submitted_at END,
      review_submitted_by = CASE WHEN $3 IN ('completed', 'not-started') OR ($4 = 'progress' AND a.review_state = 'awaiting-review') THEN NULL ELSE a.review_submitted_by END
    FROM authorized WHERE a.id = authorized.id AND authorized.notification_permission
      AND authorized.stage_progress IS NOT NULL
    RETURNING a.id`, [userId, id, status, mode, progressStage, firstStages(), workflows, ownerFlag(userId)])
}

async function updateAssigneeProgress(userId: string, id: number, values: Record<string, unknown>, actorName: string) {
  const extra = Object.keys(values).filter((key) => !progressKeys.has(key))
  if (extra.length) throw new HttpError(400, "Progress updates can only change the workflow stage.")
  const progressStage = values.progressStage
  if (typeof progressStage !== "string" || !progressStage.trim() || progressStage.includes("\u0000")) {
    throw new HttpError(400, "Choose a valid progress stage.")
  }

  const current = await query<{
    id: number
    category: string | null
    status: string
    progress_stage: string
    progress: number
    assignee_user_id: string
    review_state: string | null
  }>(`SELECT a.id, a.category, a.status, a.progress_stage, a.progress, a.assignee_user_id, a.review_state
      FROM public.assignments a
      JOIN public.team_memberships actor ON actor.team_id = a.team_id AND actor.user_id = $1
      WHERE a.id = $2`, [userId, id])
  const row = current[0]
  if (!row) return []
  if (row.status === "completed") throw new HttpError(403, "Completed assignments stay locked until they are reopened.")
  if (row.assignee_user_id !== userId && !actorIsOwner(userId)) {
    const admin = await query<{ role: string }>(
      `SELECT role FROM public.team_memberships WHERE user_id = $1 AND team_id = (
         SELECT team_id FROM public.assignments WHERE id = $2
       )`,
      [userId, id],
    )
    if (admin[0]?.role !== "admin") throw new HttpError(403, "Only the current assignee or a team admin can update progress.")
  }
  if (!isAssignmentType(row.category) || !isWorkflowStageForType(row.category, progressStage)) {
    throw new HttpError(400, "Choose a progress stage for this assignment type.")
  }
  const nextProgress = assignmentWorkflows[row.category].find((item) => item.value === progressStage)!.progress
  const nextStatus = "ongoing"
  const withdrawReview = row.review_state === "awaiting-review" && progressStage !== getFinalWorkflowStage(row.category)

  const updated = await query<{ id: number }>(`WITH current_assignment AS MATERIALIZED (${lockAssignmentProgress("$2")}),
    authorized AS MATERIALIZED (
      SELECT id, ${authorizeNotification} AS notification_permission
      FROM current_assignment
      WHERE status <> 'completed'
        AND ($7::jsonb -> category) ? $3
    )
    UPDATE public.assignments a SET status = 'ongoing', progress_stage = $3, progress = $4, updated_at = now(),
      review_state = CASE WHEN $5::boolean THEN NULL ELSE a.review_state END,
      review_submitted_at = CASE WHEN $5::boolean THEN NULL ELSE a.review_submitted_at END,
      review_submitted_by = CASE WHEN $5::boolean THEN NULL ELSE a.review_submitted_by END
    FROM authorized WHERE a.id = authorized.id AND authorized.notification_permission
    RETURNING a.id`, [userId, id, progressStage, nextProgress, withdrawReview, ownerFlag(userId), workflows])

  if (updated[0] && (row.progress_stage !== progressStage || row.status !== nextStatus || row.progress !== nextProgress)) {
    await query(
      `INSERT INTO assignment_progress_events
        (assignment_id, actor_user_id, previous_stage, next_stage, previous_progress, next_progress, previous_status, next_status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [id, userId, row.progress_stage, progressStage, row.progress, nextProgress, row.status, nextStatus],
    )
    const previousLabel = row.progress_stage
    await query(
      `INSERT INTO assignment_activities (assignment_id, user_id, actor_name, action, message)
       VALUES ($1, $2, $3, 'updated', $4)`,
      [id, userId, actorName, `${actorName} updated the progress of the assignment from ${previousLabel} (${row.progress}%) to ${progressStage} (${nextProgress}%)${row.status === "not-started" ? " and started the assignment" : ""}`],
    )
  }
  return updated
}

async function deleteAssignments(userId: string, assignmentId: number | null, teamId: number | null) {
  return query<{ id: number }>(`WITH authorized AS MATERIALIZED (
      SELECT team_id FROM public.team_memberships
      WHERE user_id = $1 AND role = 'admin' AND ($3::integer IS NULL OR team_id = $3)
      UNION
      SELECT id AS team_id FROM public.teams WHERE $4::boolean AND ($3::integer IS NULL OR id = $3)
    ), deleted AS (
      DELETE FROM public.assignments a USING authorized
      WHERE a.team_id = authorized.team_id AND ($2::integer IS NULL OR a.id = $2)
      RETURNING a.id
    )
    SELECT id FROM deleted LIMIT 1`, [userId, assignmentId, teamId, ownerFlag(userId)])
}

export async function handleAssignmentMutation(req: ApiRequest, res: ApiResponse, userId: string) {
  requireMethod(req, "POST")
  res.setHeader("Cache-Control", "private, no-store")
  const origin = getHeader(req.headers, "origin")
  if (origin && origin !== getRequestOrigin(req)) throw new HttpError(403, "Use this site's assignment editor.")
  const { id, mode, teamId, values } = await readJsonBody(req) ?? {}
  const valid = values && typeof values === "object" && !Array.isArray(values)
  if (mode === "delete" || mode === "delete-all") {
    if ((mode === "delete" && !positiveId(id)) || (mode === "delete-all" && teamId != null && !positiveId(teamId))) {
      throw new HttpError(400, "Choose a valid assignment or team.")
    }
    await initFilesDb()
    const rows = await deleteAssignments(userId, mode === "delete" ? id as number : null,
      mode === "delete-all" && positiveId(teamId) ? teamId as number : null)
    sendJson(res, 200, { id: rows[0]?.id ?? null })
    return
  }
  if (!valid || (mode !== "create" && mode !== "edit" && mode !== "status" && mode !== "progress" && mode !== "assignee-progress")
    || (mode !== "create" && !positiveId(id))) {
    throw new HttpError(400, "Choose a valid assignment update.")
  }

  await initNotifboxDb()
  const input = values as Record<string, unknown>
  const rows = mode === "create" ? await createAssignment(userId, detailValues(input))
    : mode === "edit" ? await editAssignment(userId, id as number, detailValues({ ...input, allowLegacyStage: true }), input)
      : mode === "assignee-progress" ? await updateAssigneeProgress(userId, id as number, input, getActorName(req))
        : await updateWorkflow(userId, id as number, mode, input)
  if (rows[0] && (mode !== "create" || input.dueDate)) await refreshDeadlineReminderClock()
  sendJson(res, 200, { id: rows[0]?.id ?? null })
}

export { configuredOwnerUserId }
