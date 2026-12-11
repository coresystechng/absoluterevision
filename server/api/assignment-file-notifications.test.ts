import { PGlite } from "@electric-sql/pglite"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

const database = vi.hoisted(() => {
  vi.stubEnv("NEON_DATABASE_URL", "postgres://postgres:local@localhost/test")
  vi.stubEnv("VITE_NEON_BROWSER_URL", "postgres://browser_client:local@localhost/test")
  vi.stubEnv("DROPBOX_OWNER_USER_ID", "owner")
  return { query: vi.fn() }
})
vi.mock("@neondatabase/serverless", () => ({ neon: () => database }))

import { saveAssignmentFile } from "./db.js"
import { createInboxAdapter, initNotifboxDb } from "./notifications.js"

let pg: PGlite
const scope = { workspaceId: "intake/owner", recipientId: "owner" }
const upload = {
  assignmentId: 1,
  userId: "admin",
  providerFileId: "id:manual-upload",
  providerFolderId: "id:folder",
  name: "review.pdf",
  mimeType: "application/pdf",
  sizeBytes: 120,
  category: "final" as const,
  webViewLink: null,
  webContentLink: null,
}

beforeAll(async () => {
  pg = await PGlite.create()
  database.query.mockImplementation(async (sql: string, params: unknown[] = []) => (await pg.query(sql, params)).rows)
  await pg.exec("CREATE ROLE browser_client NOLOGIN")
  await initNotifboxDb()
}, 60_000)

beforeEach(async () => {
  await pg.exec(`
    TRUNCATE notifbox_private.notifications, assignments, teams, users RESTART IDENTITY CASCADE;
    INSERT INTO users (id, email) VALUES ('owner', 'owner@example.com'), ('admin', 'admin@example.com');
    INSERT INTO teams (id, name, admin_user_id) VALUES (1, 'Visible', 'admin'), (2, 'Private', 'admin');
    INSERT INTO team_memberships (team_id, user_id, role) VALUES
      (1, 'owner', 'member'), (1, 'admin', 'admin'), (2, 'admin', 'admin');
    INSERT INTO assignments (id, team_id, user_id, assignee_user_id, title) VALUES
      (1, 1, 'admin', 'admin', 'Review brief'), (2, 2, 'admin', 'admin', 'Private brief');
  `)
})

afterAll(async () => {
  await pg?.close()
  vi.unstubAllEnvs()
})

describe("assignment upload notifications", () => {
  it("notifies the owner once per saved upload and respects assignment visibility", async () => {
    const inbox = createInboxAdapter()
    const file = await saveAssignmentFile(upload)
    expect((await saveAssignmentFile(upload)).id).toBe(file.id)
    await saveAssignmentFile({ ...upload, assignmentId: 2, providerFileId: "id:private-upload" })
    await pg.query(`INSERT INTO assignment_files (assignment_id, user_id, provider_file_id, name, mime_type)
      VALUES (1, 'admin', 'id:converted-file', 'converted.pdf', 'application/pdf')`)

    expect(await inbox.listInbox(scope)).toMatchObject([{
      type: "assignment.file-uploaded",
      eventKey: `assignment.file-uploaded:1:${file.id}`,
      title: "Review brief",
      body: "File uploaded: review.pdf",
    }])
    expect(await inbox.getUnreadCount(scope)).toBe(1)
    await pg.query("DELETE FROM team_memberships WHERE team_id = 1 AND user_id = 'owner'")
    expect(await inbox.listInbox(scope)).toEqual([])
    expect(await inbox.getUnreadCount(scope)).toBe(0)
  })

  it("rolls back the saved file when notification publication fails", async () => {
    await pg.exec(`ALTER TABLE notifbox_private.notifications ADD CONSTRAINT test_reject_file_event
      CHECK (type <> 'assignment.file-uploaded')`)
    try {
      await expect(saveAssignmentFile(upload)).rejects.toThrow(/test_reject_file_event/)
      expect((await pg.query("SELECT id FROM assignment_files")).rows).toEqual([])
    } finally {
      await pg.exec("ALTER TABLE notifbox_private.notifications DROP CONSTRAINT test_reject_file_event")
    }
  })

  it("still saves uploads when the pilot owner is unconfigured", async () => {
    vi.stubEnv("DROPBOX_OWNER_USER_ID", "")
    try {
      expect(await saveAssignmentFile(upload)).toMatchObject({ name: upload.name })
      expect(await createInboxAdapter().getUnreadCount(scope)).toBe(0)
    } finally {
      vi.stubEnv("DROPBOX_OWNER_USER_ID", "owner")
    }
  })
})
