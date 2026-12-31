import { PGlite } from "@electric-sql/pglite"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

import { initFilesDb } from "./db.js"
import { createInboxAdapter } from "./notifications.js"

const auth = vi.hoisted(() => ({ requireVerifiedUser: vi.fn() }))
vi.mock("./session.js", () => auth)
vi.mock("nodemailer", () => ({ default: { createTransport: () => ({ sendMail: vi.fn() }) } }))

const database = vi.hoisted(() => {
  process.env.NEON_DATABASE_URL = "postgres://postgres:local@localhost/test"
  process.env.VITE_NEON_BROWSER_URL = "postgres://browser_client:local@localhost/test"
  process.env.DROPBOX_OWNER_USER_ID = "owner"
  return { query: vi.fn() }
})
vi.mock("@neondatabase/serverless", () => ({ neon: () => database }))

import handler from "../../api/client-submissions.js"

let pg: PGlite

function response() {
  const res = {
    body: "",
    setHeader: vi.fn(),
    status: vi.fn(),
    json: vi.fn(),
    end: vi.fn((body?: string) => { res.body = body ?? "" }),
  }
  res.status.mockReturnValue(res)
  return res
}

async function post(userId: string, view: string, body: object) {
  auth.requireVerifiedUser.mockResolvedValueOnce({ id: userId, email: `${userId}@example.test`, name: userId })
  const res = response()
  await handler({
    method: "POST",
    url: "/api/notifications",
    headers: { host: "example.test", authorization: "Bearer test-token" },
    query: { subroute: "notifications", view },
    body,
  } as never, res as never)
  return { status: res.status.mock.calls[0]?.[0] as number, body: res.json.mock.calls[0]?.[0] }
}

beforeAll(async () => {
  pg = await PGlite.create()
  database.query.mockImplementation(async (sql: string, params: unknown[] = []) => (await pg.query(sql, params)).rows)
  await pg.exec("CREATE ROLE browser_client NOLOGIN")
  await initFilesDb()
}, 60_000)

beforeEach(async () => {
  process.env.DROPBOX_OWNER_USER_ID = "owner"
  auth.requireVerifiedUser.mockReset()
  await pg.exec(`
    TRUNCATE assignment_comments, assignment_admin_notes, assignment_extension_requests,
      assignment_progress_events, assignment_activities, assignments, team_memberships, teams, users CASCADE;
    INSERT INTO users (id, email, display_name) VALUES
      ('owner', 'owner@example.test', 'Owner'),
      ('admin', 'admin@example.test', 'Admin'),
      ('member', 'member@example.test', 'Member'),
      ('other', 'other@example.test', 'Other'),
      ('outsider', 'outsider@example.test', 'Outsider');
    INSERT INTO teams (id, name, admin_user_id) VALUES (1, 'Alpha', 'admin'), (2, 'Beta', 'owner');
    INSERT INTO team_memberships (team_id, user_id, role) VALUES
      (1, 'admin', 'admin'), (1, 'member', 'member'), (1, 'other', 'member'),
      (2, 'owner', 'admin'), (2, 'outsider', 'member');
    INSERT INTO assignments (id, user_id, team_id, assignee_user_id, title, category, status, progress_stage, progress, notes, due_date)
    VALUES
      (11, 'admin', 1, 'member', 'Assigned brief', 'Assignment', 'not-started', 'drafting', 0, 'Private client note', '2026-12-22'),
      (12, 'admin', 1, 'other', 'Other work', 'Assignment', 'ongoing', 'content-refinement', 60, 'Secret', '2026-12-23'),
      (21, 'owner', 2, 'outsider', 'Cross team', 'Assignment', 'ongoing', 'drafting', 20, 'Hidden', '2026-12-24');
  `)
})

afterAll(async () => { await pg?.close() })

describe("assignment permissions and collaboration", () => {
  it("validates Website assignee progress and completes its review", async () => {
    await pg.exec("UPDATE assignments SET category = 'Website', progress_stage = 'requirements-review' WHERE id = 11")
    expect((await post("member", "assignment-update", { id: 11, mode: "assignee-progress", values: { progressStage: "draft-design" } })).status).toBe(400)
    expect((await post("member", "assignment-update", { id: 11, mode: "assignee-progress", values: { progressStage: "testing-qa" } })).status).toBe(200)
    expect((await pg.query("SELECT status, progress_stage, progress FROM assignments WHERE id = 11")).rows)
      .toEqual([{ status: "ongoing", progress_stage: "testing-qa", progress: 75 }])
    await post("member", "assignment-update", { id: 11, mode: "assignee-progress", values: { progressStage: "final-review" } })
    expect((await post("member", "assignment-collaboration", { action: "submit-review", assignmentId: 11 })).status).toBe(200)
    const revision = (await pg.query<{ review_revision: number }>("SELECT review_revision FROM assignments WHERE id = 11")).rows[0].review_revision
    expect((await post("admin", "assignment-collaboration", { action: "approve-review", assignmentId: 11, reviewRevision: revision })).status).toBe(200)
    expect((await pg.query("SELECT category, status, progress_stage, progress FROM assignments WHERE id = 11")).rows)
      .toEqual([{ category: "Website", status: "completed", progress_stage: "final-review", progress: 100 }])
  })

  it("activates a not-started assignment on the first assignee progress update", async () => {
    const result = await post("member", "assignment-update", { id: 11, mode: "assignee-progress", values: { progressStage: "content-refinement" } })
    expect(result).toEqual({ status: 200, body: { id: 11 } })
    expect((await pg.query("SELECT status, progress_stage, progress FROM assignments WHERE id = 11")).rows)
      .toEqual([{ status: "ongoing", progress_stage: "content-refinement", progress: 60 }])
    expect((await pg.query("SELECT previous_status, next_status, previous_progress, next_progress FROM assignment_progress_events WHERE assignment_id = 11")).rows)
      .toEqual([{ previous_status: "not-started", next_status: "ongoing", previous_progress: 0, next_progress: 60 }])
    await pg.exec(`INSERT INTO assignment_activities (assignment_id, user_id, actor_name, action, message)
      VALUES (11, 'admin', 'Owner', 'updated', 'Owner added a comment')`)
    const activity = await post("admin", "assignment-read", { action: "activities", id: 11 })
    expect(activity.body.activities).toEqual([
      expect.objectContaining({ actor_name: "Member", message: "Member updated the progress of the assignment. Assignment is 60% complete." }),
      expect.objectContaining({ actor_name: "Admin", message: "Admin added a comment" }),
    ])
  })

  it("rejects forged progress fields, unassigned members, and completed edits", async () => {
    expect((await post("member", "assignment-update", { id: 11, mode: "assignee-progress", values: { progressStage: "drafting", status: "completed" } })).status).toBe(400)
    expect((await post("other", "assignment-update", { id: 11, mode: "assignee-progress", values: { progressStage: "drafting" } })).status).toBe(403)
    expect((await post("outsider", "assignment-update", { id: 11, mode: "assignee-progress", values: { progressStage: "drafting" } })).body).toEqual({ id: null })
    await pg.exec("UPDATE assignments SET status = 'completed', progress = 100 WHERE id = 11")
    expect((await post("member", "assignment-update", { id: 11, mode: "assignee-progress", values: { progressStage: "final-review" } })).status).toBe(403)
    expect((await post("member", "assignment-update", { id: 11, mode: "status", values: { status: "ongoing", progressStage: "drafting" } })).body).toEqual({ id: null })
  })

  it("redacts notes and tracking for unassigned members and hides activity", async () => {
    const listed = await post("other", "assignment-read", { action: "get", id: 11 })
    expect(listed.status).toBe(200)
    expect(listed.body.assignment).toMatchObject({ id: 11, notes: null, tracking_code: "" })
    const activities = await post("other", "assignment-read", { action: "activities", id: 11 })
    expect(activities.body.activities).toEqual([])
    const assigned = await post("member", "assignment-read", { action: "get", id: 11 })
    expect(assigned.body.assignment.notes).toBe("Private client note")
    expect((await post("outsider", "assignment-read", { action: "get", id: 11 })).body.assignment).toBeNull()
  })

  it("runs review, revision, blocker, and extension cycles without changing the three statuses early", async () => {
    await post("member", "assignment-update", { id: 11, mode: "assignee-progress", values: { progressStage: "final-review" } })
    expect((await post("member", "assignment-collaboration", { action: "submit-review", assignmentId: 11 })).status).toBe(200)
    expect((await post("member", "assignment-collaboration", { action: "submit-review", assignmentId: 11 })).status).toBe(409)
    expect((await pg.query("SELECT status, progress, review_state FROM assignments WHERE id = 11")).rows)
      .toEqual([{ status: "ongoing", progress: 95, review_state: "awaiting-review" }])
    const revision = (await pg.query<{ review_revision: number }>("SELECT review_revision FROM assignments WHERE id = 11")).rows[0].review_revision
    expect((await post("admin", "assignment-collaboration", { action: "request-revision", assignmentId: 11, reviewRevision: revision, explanation: "Tighten the conclusion." })).status).toBe(200)
    expect((await pg.query("SELECT review_state, status FROM assignments WHERE id = 11")).rows)
      .toEqual([{ review_state: "revision-requested", status: "ongoing" }])
    await post("member", "assignment-collaboration", { action: "submit-review", assignmentId: 11 })
    const nextRevision = (await pg.query<{ review_revision: number }>("SELECT review_revision FROM assignments WHERE id = 11")).rows[0].review_revision
    expect((await post("admin", "assignment-collaboration", { action: "approve-review", assignmentId: 11, reviewRevision: revision })).status).toBe(409)
    expect((await post("admin", "assignment-collaboration", { action: "approve-review", assignmentId: 11, reviewRevision: nextRevision })).status).toBe(200)
    expect((await pg.query("SELECT status, progress FROM assignments WHERE id = 11")).rows).toEqual([{ status: "completed", progress: 100 }])

    await pg.exec("UPDATE assignments SET status = 'ongoing', progress = 60, progress_stage = 'content-refinement' WHERE id = 12")
    expect((await post("other", "assignment-collaboration", { action: "block", assignmentId: 12, reason: "missing-lecture-materials", message: "Need week 3 slides" })).status).toBe(200)
    expect((await pg.query("SELECT status, progress, blocked, due_date FROM assignments WHERE id = 12")).rows[0])
      .toMatchObject({ status: "ongoing", progress: 60, blocked: true })
    expect((await post("other", "assignment-collaboration", { action: "request-extension", assignmentId: 12, dueDate: "2026-12-30", reason: "Need more source material" })).status).toBe(200)
    expect((await pg.query("SELECT due_date FROM assignments WHERE id = 12")).rows[0].due_date).toBeTruthy()
    const requestId = (await pg.query<{ id: number }>("SELECT id FROM assignment_extension_requests WHERE assignment_id = 12")).rows[0].id
    expect((await post("admin", "assignment-collaboration", { action: "decide-extension", assignmentId: 12, requestId, decision: "approved" })).status).toBe(200)
    expect(new Date((await pg.query<{ due_date: string | Date }>("SELECT due_date FROM assignments WHERE id = 12")).rows[0].due_date).toISOString().slice(0, 10)).toBe("2026-12-30")
  })

  it("keeps private admin notes away from members and records comments", async () => {
    expect((await post("member", "assignment-collaboration", { action: "comment", assignmentId: 11, body: "Can you confirm the brief?" })).status).toBe(200)
    const commentId = (await pg.query<{ id: number }>("SELECT id FROM assignment_comments WHERE assignment_id = 11")).rows[0].id
    expect((await post("admin", "assignment-collaboration", { action: "comment", assignmentId: 11, body: "Yes, use the attached brief.", parentId: commentId })).status).toBe(200)
    const inbox = createInboxAdapter(undefined, { memberInbox: true })
    for (const recipientId of ["member", "admin"]) {
      const items = await inbox.listInbox({ workspaceId: `intake/${recipientId}`, recipientId })
      expect(items.filter((item) => item.type === "assignment.comment")).toEqual([
        expect.objectContaining({ eventKey: expect.stringMatching(/^assignment\.comment:11:\d+$/) }),
      ])
    }
    expect(await inbox.listInbox({ workspaceId: "intake/other", recipientId: "other" })).toEqual([])
    expect((await post("admin", "assignment-collaboration", { action: "admin-note", assignmentId: 11, body: "Client asked for a quieter tone." })).status).toBe(200)
    expect((await post("member", "assignment-collaboration", { action: "admin-note", assignmentId: 11, body: "Should fail" })).status).toBe(403)
    const memberThread = await post("member", "assignment-collaboration", { action: "thread", assignmentId: 11 })
    expect(memberThread.body.notes).toEqual([])
    expect(memberThread.body.comments).toHaveLength(2)
    const adminThread = await post("admin", "assignment-collaboration", { action: "thread", assignmentId: 11 })
    expect(adminThread.body.notes).toHaveLength(1)
    expect((await post("other", "assignment-collaboration", { action: "thread", assignmentId: 11 })).status).toBe(403)
  })

  it("revokes assignee rights immediately after reassignment", async () => {
    expect((await post("admin", "assignment-update", {
      id: 11,
      mode: "edit",
      values: {
        teamId: 1, assigneeUserId: "other", title: "Assigned brief", category: "Assignment",
        priority: "medium", status: "not-started", progressStage: "drafting", dueDate: "2026-12-22", dueTime: null, notes: "Private client note",
      },
    })).body).toEqual({ id: 11 })
    expect((await post("member", "assignment-update", { id: 11, mode: "assignee-progress", values: { progressStage: "drafting" } })).status).toBe(403)
    expect((await post("other", "assignment-update", { id: 11, mode: "assignee-progress", values: { progressStage: "drafting" } })).body).toEqual({ id: 11 })
  })
})
