import { PGlite } from "@electric-sql/pglite"
import { afterAll, beforeAll, describe, expect, it } from "vitest"

import {
  applyAssignmentWorkflowMigration,
  assessAssignmentWorkflowMigration,
  dryRunAssignmentWorkflowMigration,
  rollbackAssignmentWorkflowMigration,
} from "./workflow-migration.js"

let pg: PGlite
const query = async <T>(sql: string, params: readonly unknown[] = []) =>
  (await pg.query(sql, [...params])).rows as T[]

beforeAll(async () => {
  pg = await PGlite.create()
  await pg.exec(`
    CREATE TABLE assignments (
      id INTEGER PRIMARY KEY,
      category TEXT,
      status TEXT NOT NULL,
      progress_stage TEXT NOT NULL,
      progress INTEGER NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    INSERT INTO assignments (id, category, status, progress_stage, progress) VALUES
      (1, 'Assignment', 'ongoing', 'ai-draft', 15),
      (2, 'Assignment', 'ongoing', 'humaned', 30),
      (3, 'Dissertation', 'ongoing', 'humaned', 30),
      (4, 'Design', 'ongoing', 'feedback', 60),
      (5, 'Design', 'ongoing', 'concept', 15),
      (6, 'Assignment', 'not-started', 'ai-draft', 0),
      (7, 'Assignment', 'completed', 'final-review', 100),
      (8, 'Copywriting', 'ongoing', 'plagiarism-check', 60);
  `)
}, 60_000)

afterAll(async () => { await pg?.close() })

describe("assignment workflow migration", () => {
  it("assesses and dry-runs without writing", async () => {
    const assessment = await assessAssignmentWorkflowMigration(query)
    expect(assessment.mapped).toBeGreaterThan(0)
    expect(assessment.ambiguous).toBeGreaterThan(0)
    const dryRun = await dryRunAssignmentWorkflowMigration(query)
    expect(dryRun.writes).toBe(0)
    expect((await query<{ progress_stage: string }>("SELECT progress_stage FROM assignments WHERE id = 1"))[0].progress_stage).toBe("ai-draft")
  })

  it("maps unambiguous records, retains ambiguous progress, and rolls back", async () => {
    await applyAssignmentWorkflowMigration(query)
    expect((await query("SELECT progress_stage, progress FROM assignments WHERE id = 1"))[0]).toEqual({ progress_stage: "drafting", progress: 40 })
    expect((await query("SELECT progress_stage, progress FROM assignments WHERE id = 2"))[0]).toEqual({ progress_stage: "content-refinement", progress: 60 })
    expect((await query("SELECT progress_stage, progress FROM assignments WHERE id = 3"))[0]).toEqual({ progress_stage: "humaned", progress: 30 })
    expect((await query("SELECT progress_stage, progress FROM assignments WHERE id = 4"))[0]).toEqual({ progress_stage: "feedback", progress: 60 })
    expect((await query("SELECT progress_stage, progress FROM assignments WHERE id = 5"))[0]).toEqual({ progress_stage: "concept-development", progress: 15 })
    expect((await query("SELECT status, progress FROM assignments WHERE id = 6"))[0]).toEqual({ status: "not-started", progress: 0 })
    expect((await query("SELECT status, progress FROM assignments WHERE id = 7"))[0]).toEqual({ status: "completed", progress: 100 })
    expect((await query("SELECT progress_stage, progress FROM assignments WHERE id = 8"))[0]).toEqual({ progress_stage: "plagiarism-check", progress: 60 })

    await rollbackAssignmentWorkflowMigration(query)
    expect((await query("SELECT progress_stage, progress FROM assignments WHERE id = 1"))[0]).toEqual({ progress_stage: "ai-draft", progress: 15 })
  })
})
