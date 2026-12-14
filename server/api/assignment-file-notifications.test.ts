import { PGlite } from "@electric-sql/pglite"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

const database = vi.hoisted(() => {
  vi.stubEnv("NEON_DATABASE_URL", "postgres://postgres:local@localhost/test")
  vi.stubEnv("VITE_NEON_BROWSER_URL", "postgres://browser_client:local@localhost/test")
  vi.stubEnv("DROPBOX_OWNER_USER_ID", "owner")
  return { query: vi.fn() }
})
vi.mock("@neondatabase/serverless", () => ({ neon: () => database }))
vi.mock("./session.js", () => ({ requireVerifiedUser: async () => ({ id: "admin" }) }))
const storage = vi.hoisted(() => ({ upload: vi.fn(), finish: vi.fn() }))
vi.mock("./dropbox.js", () => ({
  getOwnerAccessToken: async () => "test-token",
  getOrCreateAssignmentCategoryFolder: async () => "id:folder",
  uploadDropboxFile: storage.upload,
  finishDropboxUploadSession: storage.finish,
}))

import uploadHandler from "../../api/assignment-files/upload.js"
import finishHandler from "./assignment-file-upload-session-finish.js"
import { saveAssignmentFile } from "./db.js"
import { publishPendingAssignmentFileNotifications } from "./assignment-file-notifications.js"
import { createInboxAdapter, initNotifboxDb } from "./notifications.js"
import type { ApiRequest, ApiResponse } from "./http.js"

let pg: PGlite
const executeQuery = async (sql: string, params: unknown[] = []) => (await pg.query(sql, params)).rows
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
  database.query.mockImplementation(executeQuery)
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
  it("keeps the upload outbox private from the browser role", async () => {
    const access = await pg.query(`SELECT
      has_schema_privilege('browser_client', 'assignment_file_private', 'USAGE') AS schema,
      has_table_privilege('browser_client', 'assignment_file_private.notification_outbox', 'SELECT,INSERT,UPDATE,DELETE') AS outbox`)
    expect(access.rows).toEqual([{ schema: false, outbox: false }])
  })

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

  it("queues one assignee email per brief upload and skips other file categories", async () => {
    await pg.exec("UPDATE assignments SET assignee_user_id = 'owner' WHERE id = 1")
    const brief = { ...upload, providerFileId: "id:new-brief", category: "brief" as const }
    const file = await saveAssignmentFile(brief)
    await saveAssignmentFile(brief)
    await saveAssignmentFile(upload)
    expect((await pg.query("SELECT file_id, kind, recipient_user_id FROM assignment_email_private.deliveries")).rows)
      .toEqual([{ file_id: file.id, kind: "brief", recipient_user_id: "owner" }])
  })

  it("keeps the attachment and retries durable publication after a Notifbox outage", async () => {
    const countOutbox = async () => (await pg.query("SELECT file_id FROM assignment_file_private.notification_outbox")).rows.length
    await pg.exec(`ALTER TABLE notifbox_private.notifications ADD CONSTRAINT test_reject_file_event
      CHECK (type <> 'assignment.file-uploaded')`)
    try {
      const file = await saveAssignmentFile(upload)
      expect((await pg.query("SELECT id FROM assignment_files")).rows).toEqual([{ id: file.id }])
      expect(await countOutbox()).toBe(1)
      expect(await createInboxAdapter().getUnreadCount(scope)).toBe(0)
      await expect(publishPendingAssignmentFileNotifications()).rejects.toThrow(/test_reject_file_event/)
      expect(await countOutbox()).toBe(1)
    } finally {
      await pg.exec("ALTER TABLE notifbox_private.notifications DROP CONSTRAINT test_reject_file_event")
    }
    expect(await publishPendingAssignmentFileNotifications()).toBe(1)
    expect(await countOutbox()).toBe(0)
    expect(await publishPendingAssignmentFileNotifications()).toBe(0)
    expect(await createInboxAdapter().getUnreadCount(scope)).toBe(1)
  })

  it("recovers from an ambiguous metadata response with the same Dropbox ID", async () => {
    database.query.mockImplementationOnce(async (sql: string, params: unknown[] = []) => {
      expect(sql).toContain("WITH saved AS")
      await executeQuery(sql, params)
      throw new Error("database response lost after commit")
    })
    expect(await saveAssignmentFile(upload)).toMatchObject({ provider_file_id: upload.providerFileId })
    expect((await pg.query("SELECT provider_file_id FROM assignment_files")).rows).toEqual([{ provider_file_id: upload.providerFileId }])
    expect(await createInboxAdapter().getUnreadCount(scope)).toBe(1)
  })

  it.each([
    ["direct", uploadHandler, storage.upload, {}],
    ["resumable", finishHandler, storage.finish, { sessionId: "session", offset: "1" }],
  ] as const)("returns the committed %s attachment when delivery and activity logging fail", async (mode, handler, sendFile, extra) => {
    const providerFileId = `id:${mode}`
    sendFile.mockResolvedValueOnce({ id: providerFileId, name: "review.pdf", size: 2 })
    await pg.exec(`
      ALTER TABLE notifbox_private.notifications ADD CONSTRAINT test_reject_file_event CHECK (type <> 'assignment.file-uploaded');
      ALTER TABLE assignment_activities ADD CONSTRAINT test_reject_activity CHECK (message = 'never');
    `)
    try {
      const req = {
        method: "POST",
        query: { assignmentId: "1", category: "final", ...extra },
        headers: { "x-file-name": "review.pdf", "x-file-size": "2", "x-file-type": "application/pdf" },
        body: Buffer.alloc(mode === "direct" ? 2 : 1),
      } as unknown as ApiRequest
      const json = vi.fn()
      const status = vi.fn().mockReturnValue({ json })
      await handler(req, { status } as unknown as ApiResponse)
      expect(status).toHaveBeenCalledWith(200)
      expect(json).toHaveBeenCalledWith({ file: expect.objectContaining({ providerFileId, status: "ready" }) })
      expect(sendFile).toHaveBeenCalledOnce()
      expect((await pg.query("SELECT file_id FROM assignment_file_private.notification_outbox")).rows).toHaveLength(1)
    } finally {
      await pg.exec(`
        ALTER TABLE notifbox_private.notifications DROP CONSTRAINT test_reject_file_event;
        ALTER TABLE assignment_activities DROP CONSTRAINT test_reject_activity;
      `)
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
