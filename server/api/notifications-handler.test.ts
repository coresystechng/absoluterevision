import { PGlite } from "@electric-sql/pglite"
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

import { HttpError } from "./http.js"
import { initFilesDb } from "./db.js"

const auth = vi.hoisted(() => ({ requireVerifiedUser: vi.fn() }))
vi.mock("./session.js", () => auth)
const smtp = vi.hoisted(() => ({ sendMail: vi.fn() }))
vi.mock("nodemailer", () => ({ default: { createTransport: () => smtp } }))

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

function notificationRequest() {
  return {
    method: "GET",
    url: "/api/notifications",
    headers: { host: "example.test", authorization: "Bearer test-token" },
    query: { subroute: "notifications" },
  }
}

beforeAll(async () => {
  pg = await PGlite.create()
  database.query.mockImplementation(async (sql: string, params: unknown[] = []) => (await pg.query(sql, params)).rows)
  await pg.exec("CREATE ROLE browser_client NOLOGIN")
}, 60_000)

beforeEach(() => {
  process.env.NEON_DATABASE_URL = "postgres://postgres:local@localhost/test"
  process.env.VITE_NEON_BROWSER_URL = "postgres://browser_client:local@localhost/test"
  process.env.DROPBOX_OWNER_USER_ID = "owner"
  auth.requireVerifiedUser.mockReset().mockResolvedValue({ id: "owner", email: "owner@example.com", name: "Owner" })
  database.query.mockClear()
})

afterAll(async () => { await pg?.close() })
afterEach(() => vi.unstubAllEnvs())

describe("deployed /api/notifications alias", () => {
  it("authorizes assignment writes against both teams and publishes only the accepted edit", async () => {
    await initFilesDb()
    await pg.exec(`
      INSERT INTO users (id, email) VALUES ('owner', 'owner@example.test'), ('admin', 'admin@example.test'), ('member', 'member@example.test');
      INSERT INTO teams (id, name, admin_user_id) VALUES (101, 'Visible', 'admin'), (102, 'Restricted', 'owner');
      INSERT INTO team_memberships (team_id, user_id, role) VALUES
        (101, 'owner', 'member'), (101, 'admin', 'admin'), (101, 'member', 'member'), (102, 'owner', 'admin');
    `)
    const req = notificationRequest()
    const submit = async (userId: string, body: object) => {
      auth.requireVerifiedUser.mockResolvedValueOnce({ id: userId })
      const res = response()
      await handler({ ...req, method: "POST", query: { ...req.query, view: "assignment-update" }, body } as never, res as never)
      expect(res.status).toHaveBeenCalledWith(200)
      return res.json.mock.calls[0]?.[0] as { id: number | null }
    }
    const values = { teamId: 101, assigneeUserId: "member", title: "History project", category: "Assignment",
      priority: "high", status: "ongoing", progressStage: "content-refinement", dueDate: "2027-02-03", dueTime: "15:45", notes: null }
    const { id } = await submit("admin", { mode: "create", userId: "member", values })
    expect(id).toBeTypeOf("number")
    expect(await submit("member", { id, mode: "status", values: { status: "completed", progressStage: "final-review" } })).toEqual({ id: null })
    auth.requireVerifiedUser.mockResolvedValueOnce({ id: "member" })
    const forged = response()
    await handler({ ...req, method: "POST", query: { ...req.query, view: "assignment-update" }, body: { id, mode: "assignee-progress", values: { progressStage: "grammar-check", status: "completed" } } } as never, forged as never)
    expect(forged.status).toHaveBeenCalledWith(400)
    expect(await submit("member", { id, mode: "assignee-progress", values: { progressStage: "grammar-check" } })).toEqual({ id })
    expect((await pg.query("SELECT status, progress_stage, progress FROM assignments WHERE id = $1", [id])).rows)
      .toEqual([{ status: "ongoing", progress_stage: "grammar-check", progress: 80 }])
    expect(await submit("admin", { id, mode: "edit", values: { ...values, teamId: 102, assigneeUserId: "owner" } })).toEqual({ id: null })
    expect(await submit("admin", { id, mode: "edit", values: { ...values, title: "Revised", assigneeUserId: "owner" } })).toEqual({ id })
    expect(await submit("admin", { id, mode: "progress", values: { status: "ongoing", progressStage: "grammar-check", progress: 99 } })).toEqual({ id })
    expect(await submit("admin", { id, mode: "status", values: { status: "completed", progressStage: "grammar-check" } })).toEqual({ id })
    expect((await pg.query("SELECT user_id, assignee_user_id, title, progress, progress_stage FROM assignments WHERE id = $1", [id])).rows)
      .toEqual([{ user_id: "admin", assignee_user_id: "owner", title: "Revised", progress: 100, progress_stage: "grammar-check" }])
    expect((await pg.query("SELECT type FROM notifbox_private.notifications ORDER BY sequence_id")).rows)
      .toEqual([{ type: "assignment.handoff" }, { type: "assignment.created" }, { type: "assignment.progress-changed" },
        { type: "assignment.handoff" }, { type: "assignment.progress-changed" }, { type: "assignment.status-changed" }])
    expect((await pg.query(`SELECT kind, recipient_user_id FROM assignment_email_private.deliveries
      WHERE assignment_id = $1 ORDER BY created_at`, [id])).rows).toEqual([
      { kind: "assigned", recipient_user_id: "member" },
      { kind: "reassigned", recipient_user_id: "owner" },
      { kind: "completed", recipient_user_id: "owner" },
    ])
    expect(await submit("member", { id, mode: "delete" })).toEqual({ id: null })
    expect(await submit("admin", { mode: "delete-all", teamId: 102 })).toEqual({ id: null })
    expect(await submit("admin", { id, mode: "delete" })).toEqual({ id })
    await pg.exec("TRUNCATE notifbox_private.notifications CASCADE")
  })

  it("sends private Gmail alerts after authorized saves and retries only for the current assignee", async () => {
    await initFilesDb()
    vi.stubEnv("ASSIGNMENT_EMAIL_ORIGIN", "https://example.test")
    vi.stubEnv("GMAIL_SMTP_APP_PASSWORD", "test-app-password")
    vi.stubEnv("VERCEL_ENV", undefined)
    smtp.sendMail.mockReset()
      .mockRejectedValueOnce(Object.assign(new Error("private SMTP reply"), { responseCode: 451 }))
      .mockResolvedValue({ accepted: ["email-editor@example.test"] })
    await pg.exec(`
      INSERT INTO users (id, email) VALUES ('email-admin', 'email-admin@example.test'),
        ('email-editor', 'email-editor@example.test'), ('email-next', 'email-next@example.test');
      INSERT INTO teams (id, name, admin_user_id) VALUES (201, 'Email pilot', 'email-admin');
      INSERT INTO team_memberships (team_id, user_id, role) VALUES
        (201, 'email-admin', 'admin'), (201, 'email-editor', 'member'), (201, 'email-next', 'member');
    `)
    const req = notificationRequest()
    const post = async (view: string, body: object, userId = "email-admin", origin = "https://example.test") => {
      auth.requireVerifiedUser.mockResolvedValueOnce({ id: userId })
      const res = response()
      await handler({ ...req, method: "POST", headers: { ...req.headers, origin, "x-forwarded-proto": "https" },
        query: { ...req.query, view }, body } as never, res as never)
      expect(res.status).toHaveBeenCalledWith(200)
      return res.json.mock.calls[0]?.[0]
    }
    const values = { teamId: 201, assigneeUserId: "email-editor", title: "Editorial review",
      category: "Assignment", priority: "medium", status: "ongoing", progressStage: "content-refinement",
      dueDate: null, dueTime: null, notes: "Private instructions" }
    const { id } = await post("assignment-update", { mode: "create", values })
    expect(smtp.sendMail).not.toHaveBeenCalled()

    await post("push-flush", { assignmentId: id }, "email-editor")
    await post("push-flush", { assignmentId: id }, "email-admin", "https://other.example.test")
    expect(smtp.sendMail).not.toHaveBeenCalled()

    await post("push-flush", { assignmentId: id })
    expect(smtp.sendMail).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      to: { name: "", address: "email-editor@example.test" },
      subject: "New assignment",
      text: expect.stringContaining(`https://example.test/assignments/${id}`),
    }))
    expect(smtp.sendMail.mock.calls[0][0].text).toContain(values.title)
    expect(JSON.stringify(smtp.sendMail.mock.calls)).not.toContain(values.notes)
    const dueNow = () => pg.query(`UPDATE assignment_email_private.deliveries SET due_at = now()
      WHERE assignment_id = $1 AND outcome IS NULL`, [id])
    await dueNow()
    await Promise.all([post("push-flush", { assignmentId: id }), post("push-flush", { assignmentId: id })])
    expect(smtp.sendMail.mock.calls).toHaveLength(2)
    expect(smtp.sendMail.mock.calls[1][0].messageId).toBe(smtp.sendMail.mock.calls[0][0].messageId)

    const changed = { ...values, priority: "high", dueDate: "2027-02-03", notes: "Revised private instructions" }
    await post("assignment-update", { id, mode: "edit", values: changed })
    await post("assignment-update", { id, mode: "edit", values: changed })
    await post("assignment-update", { id, mode: "edit", values: { ...changed, assigneeUserId: "email-next" } })
    await post("push-flush", { assignmentId: id })
    expect(smtp.sendMail.mock.calls).toHaveLength(3)
    expect(smtp.sendMail).toHaveBeenLastCalledWith(expect.objectContaining({
      to: { name: "", address: "email-next@example.test" },
      subject: "Reassigned to you",
    }))
    expect((await pg.query(`SELECT kind, outcome FROM assignment_email_private.deliveries
      WHERE assignment_id = $1 ORDER BY created_at`, [id])).rows).toEqual([
      { kind: "assigned", outcome: "sent" },
      { kind: "updated", outcome: "skipped" },
      { kind: "reassigned", outcome: "sent" },
    ])
    await pg.query("DELETE FROM assignments WHERE id = $1", [id])
  })

  it("denies missing owner configuration before authentication or database access", async () => {
    delete process.env.DROPBOX_OWNER_USER_ID
    const res = response()
    await handler(notificationRequest() as never, res as never)
    expect(res.status).toHaveBeenCalledWith(503)
    expect(auth.requireVerifiedUser).not.toHaveBeenCalled()
    expect(database.query).not.toHaveBeenCalled()
  })

  it("denies signed-out callers before database access", async () => {
    auth.requireVerifiedUser.mockRejectedValue(new HttpError(401, "Sign in to continue."))
    const res = response()
    await handler(notificationRequest() as never, res as never)
    expect(res.status).toHaveBeenCalledWith(401)
    expect(database.query).not.toHaveBeenCalled()
  })

  it("scopes the member inbox and every inbox action to the member's visible handoffs", async () => {
    const req = notificationRequest()
    const inbox = async (userId: string, options: { view?: string; body?: object } = {}) => {
      auth.requireVerifiedUser.mockResolvedValueOnce({ id: userId })
      const res = response()
      const params = new URLSearchParams({ recipientId: "owner", workspaceId: "intake/owner" })
      if (options.view) params.set("view", options.view)
      await handler({
        ...req, method: options.body ? "POST" : "GET", url: `${req.url}?${params}`,
        headers: { ...req.headers, "content-type": "application/json" }, body: options.body,
      } as never, res as never)
      expect(res.status).toHaveBeenCalledWith(200)
      expect(res.setHeader).toHaveBeenCalledWith("cache-control", "private, no-store")
      return JSON.parse(res.body)
    }
    await inbox("owner")
    await pg.exec("BEGIN")
    try {
      await pg.exec(`
        INSERT INTO users (id, email) VALUES ('inbox-member', 'inbox@example.test');
        INSERT INTO users (id, email) VALUES ('owner', 'owner@example.test') ON CONFLICT (id) DO NOTHING;
        INSERT INTO teams (id, name, admin_user_id) VALUES (110, 'Inbox test', 'owner');
        INSERT INTO team_memberships (team_id, user_id, role)
        VALUES (110, 'owner', 'admin'), (110, 'inbox-member', 'member');
        SELECT set_config('absoluterevision.assignment_mutation', 'on', TRUE);
        SELECT set_config('absoluterevision.assignment_actor', 'owner', TRUE);
        INSERT INTO assignments (id, user_id, team_id, assignee_user_id, title)
        VALUES (110, 'owner', 110, 'inbox-member', 'Inbox assignment');
        SELECT notifbox_private.publish_notification('intake/inbox-member', 'internal', 'submission.ready',
          'Private activity', 'Restricted details', ARRAY['inbox-member']);
      `)
      const { items } = await inbox("inbox-member", { view: "page" })
      expect(items).toEqual([expect.objectContaining({ type: "assignment.handoff", title: "Inbox assignment" })])
      const [ownerAlert] = await inbox("owner")
      expect(ownerAlert).toMatchObject({ type: "assignment.created" })
      expect(await inbox("inbox-member", { view: "unread" })).toBe(1)
      expect(await inbox("outsider")).toEqual([])
      for (const action of ["markRead", "dismiss"]) {
        expect(await inbox("inbox-member", { body: { action, notificationId: ownerAlert.id } })).toBe(false)
        expect(await inbox("outsider", { body: { action, notificationId: items[0].id } })).toBe(false)
      }
      expect(await inbox("inbox-member", { body: { action: "markAllRead" } })).toBe(1)
      expect(await inbox("inbox-member", { view: "unread" })).toBe(0)
      expect(await inbox("owner", { view: "unread" })).toBe(1)

      await pg.exec("SELECT set_config('absoluterevision.assignment_mutation', 'off', TRUE); UPDATE assignments SET assignee_user_id = 'owner' WHERE id = 110")
      expect(await inbox("inbox-member")).toEqual([])
      expect(await inbox("inbox-member", { body: { action: "markRead", notificationId: items[0].id } })).toBe(false)
    } finally {
      await pg.exec("ROLLBACK")
    }
  })

  it("allows verified team members to enroll their own device on the configured preview origin", async () => {
    const publicKey = Buffer.concat([Buffer.from([4]), Buffer.alloc(64)]).toString("base64url")
    const authKey = Buffer.alloc(16).toString("base64url")
    vi.stubEnv("VERCEL_ENV", "preview")
    vi.stubEnv("VERCEL_BRANCH_URL", "example.test")
    vi.stubEnv("WEB_PUSH_ORIGIN", "https://example.test")
    vi.stubEnv("WEB_PUSH_VAPID_PUBLIC_KEY", publicKey)
    vi.stubEnv("WEB_PUSH_VAPID_PRIVATE_KEY", Buffer.alloc(32, 1).toString("base64url"))
    vi.stubEnv("WEB_PUSH_VAPID_SUBJECT", "mailto:hello@example.test")
    const request = notificationRequest()
    const headers = { ...request.headers, "x-forwarded-proto": "https", origin: "https://example.test" }
    const configRequest = { ...request, headers, query: { ...request.query, view: "push-config" } }
    const config = response()
    await handler(configRequest as never, config as never)
    expect(config.json).toHaveBeenCalledWith({ enabled: true, publicKey })
    const subscription = { endpoint: "https://fcm.googleapis.com/fcm/send/one", keys: { p256dh: publicKey, auth: authKey } }
    const pushRequest = {
      ...request, headers, method: "POST", query: { ...request.query, view: "push-subscription" },
      body: { action: "subscribe", subscription },
    }
    auth.requireVerifiedUser.mockResolvedValueOnce({ id: "teammate" })
    const enrolled = response()
    await handler(pushRequest as never, enrolled as never)
    expect(enrolled.json).toHaveBeenCalledWith(true)
    expect((await pg.query("SELECT workspace_id, recipient_id FROM notifbox_private.push_devices")).rows)
      .toEqual([{ workspace_id: "intake/teammate", recipient_id: "teammate" }])
    const otherUser = response()
    await handler(pushRequest as never, otherUser as never)
    expect(otherUser.json).toHaveBeenCalledWith(false)
    const invalidEndpoint = response()
    await handler({ ...pushRequest, body: { action: "subscribe", subscription: {
      ...subscription, endpoint: "https://fcm.googleapis.com.attacker.example/send/one",
    } } } as never, invalidEndpoint as never)
    expect(invalidEndpoint.status).toHaveBeenCalledWith(400)

    vi.stubEnv("VERCEL_BRANCH_URL", "other.example.test")
    const otherPreview = response()
    await handler(configRequest as never, otherPreview as never)
    expect(otherPreview.json).toHaveBeenCalledWith({ enabled: false })
    const removed = response()
    auth.requireVerifiedUser.mockResolvedValueOnce({ id: "teammate" })
    await handler({ ...pushRequest, body: { action: "unsubscribe", endpoint: subscription.endpoint } } as never, removed as never)
    expect(removed.json).toHaveBeenCalledWith(true)
    expect((await pg.query("SELECT id FROM notifbox_private.push_devices")).rows).toEqual([])
  })

  it("serves the owner inbox through the existing function with private no-store headers", async () => {
    const res = response()
    await handler(notificationRequest() as never, res as never)
    expect(res.status).toHaveBeenCalledWith(200)
    expect(JSON.parse(res.body)).toEqual([])
    expect(res.setHeader).toHaveBeenCalledWith("cache-control", "private, no-store")
    expect(res.setHeader).toHaveBeenCalledWith("content-type", "application/json; charset=utf-8")
  })
})
