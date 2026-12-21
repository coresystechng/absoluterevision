/**
 * Safe, versioned assignment workflow migration.
 *
 * Usage:
 *   node --experimental-strip-types scripts/migrate-assignment-workflows.ts assess
 *   node --experimental-strip-types scripts/migrate-assignment-workflows.ts dry-run
 *   node --experimental-strip-types scripts/migrate-assignment-workflows.ts apply
 *   node --experimental-strip-types scripts/migrate-assignment-workflows.ts rollback
 *
 * Apply and rollback require --confirm. This script never deploys and never
 * sets the assignment mutation flag, so it does not send notifications or emails.
 */
import { neon } from "@neondatabase/serverless"

import {
  applyAssignmentWorkflowMigration,
  assessAssignmentWorkflowMigration,
  dryRunAssignmentWorkflowMigration,
  rollbackAssignmentWorkflowMigration,
} from "../server/api/workflow-migration.ts"

const command = process.argv[2] ?? "assess"
const confirmed = process.argv.includes("--confirm")
const databaseUrl = process.env.NEON_DATABASE_URL

if (!databaseUrl) {
  throw new Error("Set NEON_DATABASE_URL before running the workflow migration.")
}

const sql = neon(databaseUrl)
const query = async <T>(statement: string, params: readonly unknown[] = []) =>
  (await sql.query(statement, [...params])) as T[]

function print(result: unknown) {
  console.log(JSON.stringify(result, null, 2))
}

if (command === "assess") {
  print(await assessAssignmentWorkflowMigration(query))
} else if (command === "dry-run") {
  print(await dryRunAssignmentWorkflowMigration(query))
} else if (command === "apply") {
  if (!confirmed) throw new Error("Refusing to apply without --confirm. Run dry-run first.")
  print(await applyAssignmentWorkflowMigration(query))
} else if (command === "rollback") {
  if (!confirmed) throw new Error("Refusing to roll back without --confirm.")
  print(await rollbackAssignmentWorkflowMigration(query))
} else {
  throw new Error("Use assess, dry-run, apply, or rollback.")
}
