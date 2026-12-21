import {
  assignmentTypeValues,
  calculateAssignmentProgress,
  isAssignmentType,
  listLegacyMigrationPlan,
  type AssignmentType,
} from "../../shared/assignment-workflows.js"

export const WORKFLOW_MIGRATION_ID = "20261221_category_progress_workflows_v1"

type SchemaQuery = <T>(statement: string, params?: readonly unknown[]) => Promise<T[]>

export type WorkflowMigrationRow = {
  id: number
  category: string | null
  status: string
  progress_stage: string
  progress: number
}

export type WorkflowMigrationAssessment = {
  migrationId: string
  alreadyApplied: boolean
  total: number
  current: number
  mapped: number
  ambiguous: number
  skippedNotStartedOrCompletedStageOnly: number
  rows: Array<{
    id: number
    category: AssignmentType
    status: string
    fromStage: string
    toStage: string | null
    fromProgress: number
    toProgress: number
    action: "keep-current" | "map" | "retain-ambiguous"
  }>
}

export const workflowMigrationSchema = [
  `CREATE TABLE IF NOT EXISTS schema_migrations (
    id TEXT PRIMARY KEY,
    applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE TABLE IF NOT EXISTS assignment_workflow_migration_backup (
    migration_id TEXT NOT NULL,
    assignment_id INTEGER NOT NULL,
    category TEXT,
    status TEXT NOT NULL,
    progress_stage TEXT NOT NULL,
    progress INTEGER NOT NULL,
    updated_at TIMESTAMPTZ,
    PRIMARY KEY (migration_id, assignment_id)
  )`,
] as const

function normalizeCategory(value: string | null): AssignmentType {
  return isAssignmentType(value) ? value : "Assignment"
}

function normalizeStatus(value: string): "not-started" | "ongoing" | "completed" {
  if (value === "not-started" || value === "completed") return value
  if (value === "done") return "completed"
  return "ongoing"
}

export async function ensureWorkflowMigrationSchema(query: SchemaQuery) {
  for (const statement of workflowMigrationSchema) {
    await query(statement)
  }
}

export async function assessAssignmentWorkflowMigration(query: SchemaQuery): Promise<WorkflowMigrationAssessment> {
  await ensureWorkflowMigrationSchema(query)
  const applied = await query<{ id: string }>("SELECT id FROM schema_migrations WHERE id = $1", [WORKFLOW_MIGRATION_ID])
  const assignments = await query<WorkflowMigrationRow>(
    "SELECT id, category, status, progress_stage, progress FROM assignments ORDER BY id",
  )

  const rows = assignments.map((row) => {
    const category = normalizeCategory(row.category)
    const plan = listLegacyMigrationPlan(category, row.progress_stage)
    const status = normalizeStatus(row.status)
    if (plan.kind === "current") {
      const toProgress = calculateAssignmentProgress(status, category, row.progress_stage, row.progress)
      return {
        id: row.id,
        category,
        status: row.status,
        fromStage: row.progress_stage,
        toStage: row.progress_stage,
        fromProgress: row.progress,
        toProgress,
        action: toProgress === row.progress ? "keep-current" as const : "map" as const,
      }
    }
    if (plan.kind === "mapped" && plan.nextStage) {
      return {
        id: row.id,
        category,
        status: row.status,
        fromStage: row.progress_stage,
        toStage: plan.nextStage,
        fromProgress: row.progress,
        toProgress: calculateAssignmentProgress(status, category, plan.nextStage, row.progress),
        action: "map" as const,
      }
    }
    return {
      id: row.id,
      category,
      status: row.status,
      fromStage: row.progress_stage,
      toStage: row.progress_stage,
      fromProgress: row.progress,
      toProgress: row.progress,
      action: "retain-ambiguous" as const,
    }
  })

  return {
    migrationId: WORKFLOW_MIGRATION_ID,
    alreadyApplied: applied.length > 0,
    total: rows.length,
    current: rows.filter((row) => row.action === "keep-current").length,
    mapped: rows.filter((row) => row.action === "map").length,
    ambiguous: rows.filter((row) => row.action === "retain-ambiguous").length,
    skippedNotStartedOrCompletedStageOnly: rows.filter((row) =>
      (row.status === "not-started" || row.status === "completed" || row.status === "done") && row.action === "map",
    ).length,
    rows,
  }
}

export async function dryRunAssignmentWorkflowMigration(query: SchemaQuery) {
  const assessment = await assessAssignmentWorkflowMigration(query)
  return { ...assessment, dryRun: true as const, writes: 0 }
}

export async function applyAssignmentWorkflowMigration(query: SchemaQuery) {
  const assessment = await assessAssignmentWorkflowMigration(query)
  if (assessment.alreadyApplied) {
    return { ...assessment, applied: false, reason: "already-applied" as const }
  }

  await query(
    `INSERT INTO assignment_workflow_migration_backup
      (migration_id, assignment_id, category, status, progress_stage, progress, updated_at)
     SELECT $1, id, category, status, progress_stage, progress, updated_at
     FROM assignments
     ON CONFLICT (migration_id, assignment_id) DO NOTHING`,
    [WORKFLOW_MIGRATION_ID],
  )

  for (const row of assessment.rows) {
    if (row.action !== "map" || !row.toStage) continue
    // Preserve timestamps. Do not set assignment_mutation, so triggers skip notifications and emails.
    await query(
      `UPDATE assignments
       SET progress_stage = $2, progress = $3
       WHERE id = $1`,
      [row.id, row.toStage, row.toProgress],
    )
  }

  await query("INSERT INTO schema_migrations (id) VALUES ($1) ON CONFLICT (id) DO NOTHING", [WORKFLOW_MIGRATION_ID])

  return { ...(await assessAssignmentWorkflowMigration(query)), applied: true as const }
}

export async function rollbackAssignmentWorkflowMigration(query: SchemaQuery) {
  await ensureWorkflowMigrationSchema(query)
  await query(
    `UPDATE assignments a
     SET progress_stage = b.progress_stage, progress = b.progress, category = b.category, status = b.status
     FROM assignment_workflow_migration_backup b
     WHERE b.migration_id = $1 AND a.id = b.assignment_id`,
    [WORKFLOW_MIGRATION_ID],
  )
  await query("DELETE FROM assignment_workflow_migration_backup WHERE migration_id = $1", [WORKFLOW_MIGRATION_ID])
  await query("DELETE FROM schema_migrations WHERE id = $1", [WORKFLOW_MIGRATION_ID])
  return assessAssignmentWorkflowMigration(query)
}

export function knownAssignmentTypes() {
  return assignmentTypeValues
}
