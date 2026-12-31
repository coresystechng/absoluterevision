import { PGlite } from "@electric-sql/pglite"
import { expect, it } from "vitest"
import { migrateLegacySchema } from "./legacy-schema.js"

it("canonicalizes Website without replacing its workflow or changing other categories", async () => {
  const pg = await PGlite.create()
  const migrate = () => migrateLegacySchema((sql, params = []) => pg.query(sql, [...params]))
  try {
    await migrate()
    await pg.exec(`INSERT INTO users (id, email) VALUES ('owner', 'owner@example.test');
      INSERT INTO assignments (user_id, title, category, status, progress_stage) VALUES
        ('owner', 'Website', ' website ', 'ongoing', 'testing-qa'),
        ('owner', 'Canonical', 'Website', 'ongoing', 'implementation'),
        ('owner', 'Writing', 'writing', 'ongoing', 'first-draft'),
        ('owner', 'Unknown', 'unknown', 'ongoing', 'brief-analysis');`)
    await migrate()
    expect((await pg.query("SELECT category, progress_stage FROM assignments ORDER BY id")).rows).toEqual([
      { category: "Website", progress_stage: "testing-qa" },
      { category: "Website", progress_stage: "implementation" },
      { category: "Copywriting", progress_stage: "first-draft" },
      { category: "Assignment", progress_stage: "brief-analysis" },
    ])
  } finally {
    await pg.close()
  }
}, 60_000)
