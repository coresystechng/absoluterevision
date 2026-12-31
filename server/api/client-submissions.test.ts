import { createHash, randomBytes, randomUUID } from "node:crypto"
import { PGlite } from "@electric-sql/pglite"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

const delivery = vi.hoisted(() => ({ send: vi.fn(), transport: vi.fn() }))
vi.mock("nodemailer", () => ({ default: { createTransport: delivery.transport } }))
import { enforceVerificationLimit, verificationDigest } from "./submission-verification.js"
import { sendSubmissionEmailCode, verifySubmissionEmailCode } from "./submission-email.js"

const storage = vi.hoisted(() => ({ deleteDocumentUploadFolder: vi.fn(), getOwnerAccessToken: vi.fn(), getDocumentUploadFolderPath: vi.fn() }))
vi.mock("./dropbox.js", () => storage)
import { cleanupExpiredSubmissions } from "./submission-retention.js"
import { createInboxAdapter, initNotifboxDb } from "./notifications.js"
import { publishPendingSubmissionNotifications, reconcileAbandonedSubmissionNotifications } from "./submission-notifications.js"

const database = vi.hoisted(() => {
  process.env.NEON_DATABASE_URL = "postgres://postgres:local@localhost/test"
  process.env.VITE_NEON_BROWSER_URL = "postgres://browser_client:local@localhost/test"
  process.env.DROPBOX_OWNER_USER_ID = "owner"
  process.env.SUBMISSION_EMAIL_SECRET = "test-email-secret"
  process.env.GMAIL_SMTP_APP_PASSWORD = "test-app-password"
  process.env.RESEND_EMAIL_DOMAIN = "mail.example.com"
  return { query: vi.fn() }
})
// Run the production migrations and SQL against an isolated PostgreSQL engine.
vi.mock("@neondatabase/serverless", () => ({ neon: () => database }))

import {
  countNewClientSubmissions, authorizeSubmissionUpload, convertClientSubmission, createSubmissionIntake,
  finalizeSubmissionIntake, getSubmissionDownloadFile, initClientSubmissionsDb,
  listClientSubmissions, normalizeSubmissionAssignment, normalizeSubmissionIntake,
  recordSubmissionUpload, requireSubmissionsAdmin, retrySubmissionIntake, submissionBrowserRole,
} from "./client-submissions.js"
import type { ApiRequest } from "./http.js"

let pg: PGlite
async function executePgQuery(sql: string, params: unknown[] = []) {
  return (await pg.query(sql, params)).rows
}
beforeAll(async () => {
  pg = await PGlite.create()
  database.query.mockImplementation(executePgQuery)
  await pg.exec("CREATE ROLE browser_client NOLOGIN")
  await initClientSubmissionsDb()
  await initNotifboxDb()
}, 60000)

let intakeSequence = 0
beforeEach(async () => {
  intakeSequence = 0
  delivery.send.mockReset().mockResolvedValue({ accepted: ["client@example.com"] })
  delivery.transport.mockReturnValue({ sendMail: delivery.send })
  storage.deleteDocumentUploadFolder.mockReset().mockResolvedValue(undefined)
  storage.getOwnerAccessToken.mockReset().mockResolvedValue("test-access-token")
  storage.getDocumentUploadFolderPath.mockReset().mockImplementation(({ uploadId }) => `/uploads/${uploadId}`)
  await pg.exec("TRUNCATE notifbox_private.recipient_notifications, notifbox_private.notifications, submission_email_verifications, submission_verification_limits, client_submissions, assignments, teams, users RESTART IDENTITY CASCADE")
  await pg.exec(`INSERT INTO users (id, email) VALUES ('owner','owner@example.com'), ('admin','admin@example.com'), ('member','member@example.com'), ('outsider','outsider@example.com');
    INSERT INTO teams (id, name, admin_user_id) VALUES (1, 'Editorial', 'owner'), (2, 'Other team', 'outsider');
    INSERT INTO team_memberships (team_id, user_id, role) VALUES (1,'owner','admin'), (1,'admin','admin'), (1,'member','member'), (2,'outsider','admin')`)
})
afterAll(async () => { await pg?.close() })

const intakeBody = { fullName: "Test Client", email: "CLIENT@example.com", files: [{ name: "draft.pdf", size: 100, mimeType: "application/pdf" }, { name: "figure.png", size: 200, mimeType: "image/png" }] }
const actor = { id: "admin", email: "admin@example.com", name: "Admin" }
const conversion = (submissionId: string) => ({ submissionId, title: "Client project", teamId: 1, assigneeUserId: "member", category: "Design", priority: "high", dueDate: "2026-12-20", notes: "Check the figures" })
const accessRequest = (intake: { submissionId: string; token: string }, fileIndex: number) => ({ headers: {
  "x-submission-id": intake.submissionId, "x-submission-token": intake.token, "x-submission-file-index": String(fileIndex),
} }) as unknown as ApiRequest

async function createVerifiedIntake(body = intakeBody) {
  const email = intakeSequence++ === 0 ? intakeBody.email : `client+${intakeSequence}@example.com`
  const token = randomBytes(32).toString("hex")
  await pg.query("INSERT INTO submission_email_verifications (id, email, code_hash, expires_at, verified_at, proof_hash) VALUES ($1, $2, 'unused', NOW() + INTERVAL '30 minutes', NOW(), $3)",
    [randomUUID(), email.toLowerCase(), createHash("sha256").update(token).digest("hex")])
  return createSubmissionIntake({ ...body, email, verificationToken: token })
}

async function readyIntake() {
  const intake = await createVerifiedIntake()
  for (const [index, file] of intakeBody.files.entries()) await recordSubmissionUpload(accessRequest(intake, index), { providerFileId: `${intake.submissionId}-${index}`, folderPath: "/client", name: file.name, sizeBytes: file.size })
  await finalizeSubmissionIntake(intake)
  return intake
}

describe("client submissions on PostgreSQL", () => {
  it("ignores exhausted legacy send counters and permits twenty requests per email per hour", async () => {
    const email = "client@example.com"
    const ip = "revised-limit-test"
    for (const key of [`send-ip:${ip}`, `send-email:${email}`, `send-email-cooldown:${email}`, "send-global"]) {
      await pg.query("INSERT INTO submission_verification_limits (key, attempts, started_at) VALUES ($1, 1000, NOW())", [verificationDigest(key)])
    }
    const req = { headers: {}, socket: { remoteAddress: ip } } as never
    for (let i = 0; i < 20; i++) {
      await pg.query("UPDATE submission_verification_limits SET started_at = NOW() - INTERVAL '61 seconds' WHERE key = $1", [verificationDigest(`send-v2-email-cooldown:${email}`)])
      await expect(sendSubmissionEmailCode(req, email)).resolves.toHaveProperty("challengeId")
      if (i === 0) await expect(sendSubmissionEmailCode(req, email)).rejects.toMatchObject({ statusCode: 429 })
    }
    await pg.query("UPDATE submission_verification_limits SET started_at = NOW() - INTERVAL '61 seconds' WHERE key = $1", [verificationDigest(`send-v2-email-cooldown:${email}`)])
    await expect(sendSubmissionEmailCode(req, email)).rejects.toMatchObject({ statusCode: 429 })
    expect(delivery.send).toHaveBeenCalledTimes(20)
  })

  it("uses the configured Gmail account for authentication and sender identity", async () => {
    vi.stubEnv("GMAIL_SMTP_USER", "uploads@example.com")
    try {
      await sendSubmissionEmailCode({ headers: {} } as never, "client@example.com")
      expect(delivery.transport).toHaveBeenCalledWith(expect.objectContaining({ auth: { user: "uploads@example.com", pass: "test-app-password" } }))
      expect(delivery.send).toHaveBeenCalledWith(expect.objectContaining({ from: "Absolute Revision <uploads@example.com>", replyTo: "uploads@example.com" }))
    } finally { vi.unstubAllEnvs() }
  })

  it("logs safe SMTP authentication diagnostics and removes the undelivered challenge", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {})
    delivery.send.mockRejectedValue(Object.assign(new Error("secret-code and recipient@example.com"), {
      code: "EAUTH", responseCode: 535, response: "private SMTP response",
    }))
    try {
      await expect(sendSubmissionEmailCode({ headers: {} } as never, "client@example.com")).rejects.toMatchObject({ statusCode: 503 })
      expect(log).toHaveBeenCalledWith("submission_email_delivery_failed", expect.objectContaining({ code: "EAUTH", responseCode: 535 }))
      expect(JSON.stringify(log.mock.calls)).not.toMatch(/secret-code|recipient@example.com|private SMTP response|test-app-password/)
      expect((await pg.query("SELECT id FROM submission_email_verifications")).rows).toHaveLength(0)
    } finally { log.mockRestore() }
  })

  it("releases unprocessed cleanup claims when the function work budget is exhausted", async () => {
    const intake = await readyIntake()
    await pg.query("UPDATE client_submissions SET submitted_at = NOW() - INTERVAL '15 days' WHERE id = $1", [intake.submissionId])
    const clock = vi.spyOn(Date, "now").mockReturnValueOnce(0).mockReturnValue(40_001)
    try { await expect(cleanupExpiredSubmissions()).resolves.toEqual({ deleted: 0, failed: 0 }) }
    finally { clock.mockRestore() }
    expect(storage.deleteDocumentUploadFolder).not.toHaveBeenCalled()
    expect((await pg.query("SELECT cleanup_started_at FROM client_submissions WHERE id = $1", [intake.submissionId])).rows[0]).toEqual({ cleanup_started_at: null })
  })

  it("verifies email without creating accounts and consumes the proof once for its matching email", async () => {
    const challenge = await sendSubmissionEmailCode({ headers: {}, socket: { remoteAddress: "email-test" } } as never, "CLIENT@example.com")
    const code = delivery.send.mock.calls[0][0].text.match(/code is (\d{6})/)[1]
    await expect(verifySubmissionEmailCode({ email: "other@example.com", challengeId: challenge.challengeId, code })).rejects.toMatchObject({ statusCode: 400 })
    const proof = await verifySubmissionEmailCode({ email: "client@example.com", challengeId: challenge.challengeId, code })
    await expect(createSubmissionIntake({ ...intakeBody, email: "other@example.com", verificationToken: proof.verificationToken })).rejects.toMatchObject({ statusCode: 403 })
    await expect(createSubmissionIntake({ ...intakeBody, verificationToken: proof.verificationToken })).resolves.toHaveProperty("submissionId")
    await expect(createSubmissionIntake({ ...intakeBody, verificationToken: proof.verificationToken })).rejects.toMatchObject({ statusCode: 403 })
    await expect(createSubmissionIntake(intakeBody)).rejects.toMatchObject({ statusCode: 403 })
    expect((await pg.query("SELECT count(*)::int AS count FROM users")).rows[0]).toEqual({ count: 4 })
  })

  it("limits code guesses and rejects expired codes", async () => {
    const challenge = await sendSubmissionEmailCode({ headers: {}, socket: { remoteAddress: "guess-test" } } as never, "client@example.com")
    const code = delivery.send.mock.calls[0][0].text.match(/code is (\d{6})/)[1]
    const wrong = code === "000000" ? "111111" : "000000"
    for (let i = 0; i < 5; i++) await expect(verifySubmissionEmailCode({ email: "client@example.com", challengeId: challenge.challengeId, code: wrong })).rejects.toMatchObject({ statusCode: 400 })
    await expect(verifySubmissionEmailCode({ email: "client@example.com", challengeId: challenge.challengeId, code })).rejects.toMatchObject({ statusCode: 400 })
    await pg.query("UPDATE submission_email_verifications SET attempts = 0, expires_at = NOW() - INTERVAL '1 second'")
    await expect(verifySubmissionEmailCode({ email: "client@example.com", challengeId: challenge.challengeId, code })).rejects.toMatchObject({ statusCode: 400 })
  })

  it("shares atomic request limits and never retains codes when sending fails", async () => {
    await initClientSubmissionsDb()
    const attempts = await Promise.allSettled(Array.from({ length: 10 }, () => enforceVerificationLimit("shared-ip", 3, 60000)))
    expect(attempts.filter((item) => item.status === "fulfilled")).toHaveLength(3)
    delivery.send.mockResolvedValue({ accepted: [] })
    await expect(sendSubmissionEmailCode({ headers: {}, socket: { remoteAddress: "failure-test" } } as never, "client@example.com")).rejects.toMatchObject({ statusCode: 503 })
    expect((await pg.query("SELECT id FROM submission_email_verifications")).rows).toHaveLength(0)
  })

  it("expires old unconverted submissions, preserves assignments, and removes storage before rows", async () => {
    const expired = await readyIntake()
    const converted = await readyIntake()
    await convertClientSubmission(actor, conversion(converted.submissionId))
    const fresh = await readyIntake()
    await pg.query("UPDATE client_submissions SET submitted_at = NOW() - INTERVAL '15 days' WHERE id IN ($1, $2)", [expired.submissionId, converted.submissionId])
    await expect(countNewClientSubmissions("admin")).resolves.toBe(1)
    await expect(getSubmissionDownloadFile("admin", expired.submissionId, 0)).rejects.toMatchObject({ statusCode: 404 })
    await expect(convertClientSubmission(actor, conversion(expired.submissionId))).rejects.toMatchObject({ statusCode: 409 })
    const inbox = await listClientSubmissions("admin", { search: "", status: "new", cursor: null })
    expect(inbox.submissions.map((item) => item.id)).toEqual([fresh.submissionId])
    storage.deleteDocumentUploadFolder.mockRejectedValueOnce(new Error("storage unavailable"))
    await expect(cleanupExpiredSubmissions()).resolves.toEqual({ deleted: 0, failed: 1 })
    expect((await pg.query("SELECT id FROM client_submissions WHERE id = $1", [expired.submissionId])).rows).toHaveLength(1)
    await pg.query("UPDATE client_submissions SET cleanup_started_at = NOW() - INTERVAL '16 minutes' WHERE id = $1", [expired.submissionId])
    await expect(cleanupExpiredSubmissions()).resolves.toEqual({ deleted: 1, failed: 0 })
    expect((await pg.query("SELECT id FROM client_submissions WHERE id = $1", [expired.submissionId])).rows).toHaveLength(0)
    expect((await pg.query("SELECT submission_id FROM client_submission_files WHERE submission_id = $1", [expired.submissionId])).rows).toHaveLength(0)
    expect((await pg.query("SELECT id FROM client_submissions WHERE id = $1", [converted.submissionId])).rows).toHaveLength(1)
    expect(storage.deleteDocumentUploadFolder).toHaveBeenCalledWith("test-access-token", "/client")
  })

  it("counts the whole unconverted inbox, drops converted items, and protects access", async () => {
    const intake = await readyIntake()
    for (let i = 0; i < 26; i++) await createVerifiedIntake()
    await expect(countNewClientSubmissions("admin")).resolves.toBe(27)
    await expect(countNewClientSubmissions("owner")).resolves.toBe(27)
    await convertClientSubmission(actor, conversion(intake.submissionId))
    await expect(countNewClientSubmissions("admin")).resolves.toBe(26)
    await expect(countNewClientSubmissions("member")).rejects.toMatchObject({ statusCode: 403 })
    await expect(countNewClientSubmissions("outsider")).rejects.toMatchObject({ statusCode: 403 })
  })

  it("requires different database roles for private intake data", () => {
    expect(() => submissionBrowserRole("postgres://owner@localhost/db", "postgres://owner@localhost/db")).toThrow("separate")
    expect(() => submissionBrowserRole(undefined, "postgres://browser@localhost/db")).toThrow("separate")
    expect(submissionBrowserRole("postgres://server@localhost/db", "postgres://browser@localhost/db")).toBe("browser")
  })

  it("denies direct reads from the browser database role", async () => {
    await pg.exec("GRANT USAGE ON SCHEMA public TO browser_client; SET ROLE browser_client")
    try {
      for (const table of ["client_submissions", "submission_email_verifications", "submission_verification_limits"]) {
        await expect(pg.query(`SELECT * FROM ${table}`)).rejects.toThrow("permission denied")
      }
    }
    finally { await pg.exec("RESET ROLE") }
  })

  it("groups mixed files and exposes client details without upload secrets", async () => {
    await readyIntake()
    const page = await listClientSubmissions("admin", { search: "", status: "new", cursor: null })
    expect(page.submissions).toHaveLength(1)
    expect(page.submissions[0]).toMatchObject({ fullName: "Test Client", email: "client@example.com", assignmentId: null })
    expect(page.submissions[0].files.map((file) => file.name)).toEqual(["draft.pdf", "figure.png"])
    expect(JSON.stringify(page)).not.toContain("token")
    expect(page.teams.map((team) => team.id)).toEqual([1])
  })

  it("allows the Dropbox owner and their admins, and rejects members and unrelated admins", async () => {
    await expect(requireSubmissionsAdmin("owner")).resolves.toBe("owner")
    await expect(requireSubmissionsAdmin("admin")).resolves.toBe("owner")
    await expect(requireSubmissionsAdmin("member")).rejects.toMatchObject({ statusCode: 403 })
    await expect(requireSubmissionsAdmin("outsider")).rejects.toMatchObject({ statusCode: 403 })
  })

  it("rejects forged upload credentials and changed file metadata", async () => {
    const intake = await createVerifiedIntake()
    await expect(authorizeSubmissionUpload(accessRequest({ ...intake, token: "b".repeat(64) }, 0))).rejects.toMatchObject({ statusCode: 403 })
    await expect(authorizeSubmissionUpload(accessRequest(intake, 0), { fullName: "Test Client", email: "client@example.com", fileName: "other.pdf", totalSize: 100, mimeType: "application/pdf" })).rejects.toMatchObject({ statusCode: 400 })
    await expect(authorizeSubmissionUpload(accessRequest(intake, 0))).resolves.toMatchObject({ file: { name: "draft.pdf" } })
  })

  it("converts once and commits files, contact notes, correct workflow, and activity together", async () => {
    const intake = await readyIntake()
    const ids = await Promise.all([convertClientSubmission(actor, conversion(intake.submissionId)), convertClientSubmission(actor, conversion(intake.submissionId))])
    expect(ids[0]).toBe(ids[1])
    const assignments = await pg.query<{ id: number; progress_stage: string; notes: string; assignee_user_id: string }>("SELECT * FROM assignments")
    expect(assignments.rows).toHaveLength(1)
    expect(assignments.rows[0]).toMatchObject({ progress_stage: "brief-analysis", assignee_user_id: "member" })
    expect(assignments.rows[0].notes).toContain("client@example.com")
    const files = await pg.query<{ category: string }>("SELECT * FROM assignment_files")
    expect(files.rows).toHaveLength(2)
    expect(files.rows.every((file) => file.category === "brief")).toBe(true)
    expect((await pg.query("SELECT * FROM assignment_activities")).rows).toHaveLength(1)
    expect((await pg.query("SELECT title, body FROM notifbox_private.notifications WHERE type = 'assignment.created'")).rows)
      .toEqual([{ title: "New assignment", body: "An assignment was added to your team." }])
    expect((await pg.query("SELECT kind, recipient_user_id FROM assignment_email_private.deliveries")).rows)
      .toEqual([{ kind: "assigned", recipient_user_id: "member" }])
    expect((await listClientSubmissions("admin", { search: "", status: "converted", cursor: null })).submissions[0].assignmentId).toBe(ids[0])
    await expect(authorizeSubmissionUpload(accessRequest(intake, 0))).rejects.toMatchObject({ statusCode: 403 })
  })

  it("converts a Website submission using the Website initial stage", async () => {
    const intake = await readyIntake()
    await convertClientSubmission(actor, { ...conversion(intake.submissionId), category: "Website" })
    expect((await pg.query("SELECT category, progress_stage, progress, status FROM assignments")).rows)
      .toEqual([{ category: "Website", progress_stage: "requirements-review", progress: 0, status: "not-started" }])
  })

  it("blocks conversion while files are pending and permits conversion of finalized partial uploads", async () => {
    const intake = await createVerifiedIntake()
    await recordSubmissionUpload(accessRequest(intake, 0), { providerFileId: "draft-file", folderPath: "/client", name: "draft.pdf", sizeBytes: 100 })
    await expect(convertClientSubmission(actor, conversion(intake.submissionId))).rejects.toMatchObject({ statusCode: 409 })
    expect((await pg.query("SELECT * FROM assignments")).rows).toHaveLength(0)
    await finalizeSubmissionIntake(intake)
    await expect(convertClientSubmission(actor, conversion(intake.submissionId))).resolves.toBeTypeOf("number")
    expect((await pg.query("SELECT * FROM assignment_files")).rows).toHaveLength(1)
  })

  it("rolls back the assignment and conversion marker if attaching a file fails", async () => {
    const intake = await readyIntake()
    const existing = await pg.query<{ id: number }>("INSERT INTO assignments (user_id, team_id, title) VALUES ('owner', 1, 'Existing assignment') RETURNING id")
    await pg.query("INSERT INTO assignment_files (assignment_id, user_id, provider_file_id, name, mime_type) VALUES ($1, 'owner', $2, 'Existing file', 'application/pdf')", [existing.rows[0].id, `${intake.submissionId}-0`])
    await expect(convertClientSubmission(actor, conversion(intake.submissionId))).rejects.toThrow()
    expect((await pg.query("SELECT * FROM assignments")).rows).toHaveLength(1)
    expect((await pg.query("SELECT * FROM assignment_activities")).rows).toHaveLength(0)
    expect((await pg.query<{ assignment_id: number | null; converted_at: string | null }>("SELECT assignment_id, converted_at FROM client_submissions")).rows[0]).toEqual({ assignment_id: null, converted_at: null })
  })

  it("limits converted submissions to the assigned team's admins and the owner", async () => {
    await pg.exec("INSERT INTO teams (id, name, admin_user_id) VALUES (3, 'Design', 'owner'); INSERT INTO team_memberships (team_id, user_id, role) VALUES (3, 'outsider', 'admin'), (3, 'owner', 'admin')")
    const intake = await readyIntake()
    expect((await listClientSubmissions("outsider", { search: "", status: "new", cursor: null })).submissions).toHaveLength(1)
    await convertClientSubmission(actor, conversion(intake.submissionId))
    expect((await listClientSubmissions("outsider", { search: "", status: "converted", cursor: null })).submissions).toHaveLength(0)
    await expect(getSubmissionDownloadFile("outsider", intake.submissionId, 0)).rejects.toMatchObject({ statusCode: 404 })
    expect((await listClientSubmissions("owner", { search: "", status: "converted", cursor: null })).submissions).toHaveLength(1)
  })

  it("retries failed files within the same submission without losing ready files", async () => {
    const intake = await createVerifiedIntake()
    await recordSubmissionUpload(accessRequest(intake, 0), { providerFileId: "draft-file", folderPath: "/client", name: "draft.pdf", sizeBytes: 100 })
    await finalizeSubmissionIntake(intake)
    await retrySubmissionIntake(intake)
    const page = await listClientSubmissions("owner", { search: "", status: "new", cursor: null })
    expect(page.submissions[0].files.map((file) => file.status)).toEqual(["ready", "pending"])
    await recordSubmissionUpload(accessRequest(intake, 1), { providerFileId: "image-file", folderPath: "/client", name: "figure.png", sizeBytes: 200 })
    await finalizeSubmissionIntake(intake)
    expect((await pg.query("SELECT * FROM client_submissions")).rows).toHaveLength(1)
  })

  it("expires abandoned uploads and allows admins to recover their ready files", async () => {
    const intake = await createVerifiedIntake()
    await recordSubmissionUpload(accessRequest(intake, 0), { providerFileId: "draft-file", folderPath: "/client", name: "draft.pdf", sizeBytes: 100 })
    await pg.query("UPDATE client_submissions SET submitted_at = NOW() - INTERVAL '25 hours' WHERE id = $1", [intake.submissionId])
    await expect(authorizeSubmissionUpload(accessRequest(intake, 1))).rejects.toMatchObject({ statusCode: 403 })
    const page = await listClientSubmissions("admin", { search: "", status: "new", cursor: null })
    expect(page.submissions[0].files.map((file) => file.status)).toEqual(["ready", "failed"])
    await expect(convertClientSubmission(actor, conversion(intake.submissionId))).resolves.toBeTypeOf("number")
  })

  it("denies conversion into unrelated teams and downloading missing files", async () => {
    const intake = await readyIntake()
    await expect(convertClientSubmission(actor, { ...conversion(intake.submissionId), teamId: 2, assigneeUserId: "outsider" })).rejects.toMatchObject({ statusCode: 403 })
    await expect(convertClientSubmission(actor, { ...conversion(intake.submissionId), assigneeUserId: "outsider" })).rejects.toMatchObject({ statusCode: 403 })
    await expect(getSubmissionDownloadFile("member", intake.submissionId, 0)).rejects.toMatchObject({ statusCode: 403 })
    await expect(getSubmissionDownloadFile("admin", intake.submissionId, 0)).resolves.toBe(`${intake.submissionId}-0`)
    await expect(getSubmissionDownloadFile("admin", intake.submissionId, 2)).rejects.toMatchObject({ statusCode: 404 })
  })

  it("searches and paginates without exposing another owner's submissions", async () => {
    for (let index = 0; index < 27; index++) await createVerifiedIntake({ ...intakeBody, fullName: `Client ${index}` })
    await pg.query("UPDATE client_submissions SET submitted_at = date_trunc('day', NOW()) + INTERVAL '0.123456 seconds'")
    const first = await listClientSubmissions("admin", { search: "", status: "new", cursor: null })
    const second = await listClientSubmissions("admin", { search: "", status: "new", cursor: first.nextCursor })
    expect(first.submissions).toHaveLength(25)
    expect(second.submissions).toHaveLength(2)
    expect(new Set([...first.submissions, ...second.submissions].map((item) => item.id)).size).toBe(27)
    expect((await listClientSubmissions("admin", { search: "Client 26", status: "new", cursor: null })).submissions).toHaveLength(1)
    await pg.query("UPDATE client_submissions SET owner_user_id = 'outsider'")
    expect((await listClientSubmissions("owner", { search: "", status: "all", cursor: null })).submissions).toHaveLength(0)
  })

  it("validates manifests and conversion dates before database writes", () => {
    expect(() => normalizeSubmissionIntake({ ...intakeBody, files: Array(4).fill(intakeBody.files[0]) })).toThrow("3")
    expect(() => normalizeSubmissionIntake({ ...intakeBody, files: [{ name: "script.exe", size: 100 }] })).toThrow("supported image")
    expect(() => normalizeSubmissionAssignment({ ...conversion("b0d8c443-e1bc-49f1-8e68-f0f19c02a862"), dueDate: "2026-02-30" })).toThrow("deadline")
  })

  it("publishes one owner-only generic item when concurrent final uploads make an intake ready", async () => {
    const intake = await createVerifiedIntake()
    await Promise.all(intakeBody.files.map((file, index) => recordSubmissionUpload(accessRequest(intake, index), {
      providerFileId: `${intake.submissionId}-${index}`,
      folderPath: "/private/client/path",
      name: file.name,
      sizeBytes: file.size,
    })))
    await recordSubmissionUpload(accessRequest(intake, 1), {
      providerFileId: `${intake.submissionId}-1`, folderPath: "/private/client/path", name: "figure.png", sizeBytes: 200,
    })

    const page = await createInboxAdapter().getInboxPage({ workspaceId: "intake/owner", recipientId: "owner", limit: 10, cursor: null })
    expect(page.items).toHaveLength(1)
    expect(page.items[0]).toMatchObject({
      eventKey: `submission.ready:${intake.submissionId}`,
      type: "submission.ready",
      title: "New client submission",
      body: "",
      readAt: null,
    })
    expect(JSON.stringify(page)).not.toMatch(/client@example|draft\.pdf|figure\.png|private\/client\/path/i)
    expect(await createInboxAdapter().getUnreadCount({ workspaceId: "intake/owner", recipientId: "admin" })).toBe(0)
  })

  it("publishes finalized and abandoned usable partials, but never wholly failed intakes", async () => {
    const finalized = await createVerifiedIntake()
    await recordSubmissionUpload(accessRequest(finalized, 0), {
      providerFileId: `${finalized.submissionId}-0`, folderPath: "/client", name: "draft.pdf", sizeBytes: 100,
    })
    await finalizeSubmissionIntake(finalized)

    const failed = await createVerifiedIntake()
    await finalizeSubmissionIntake(failed)

    const abandoned = await createVerifiedIntake()
    database.query.mockImplementation(async (sql: string, params: unknown[] = []) => {
      if (sql.includes("notifbox_private.publish_submission_ready")) throw new Error("simulated notification transaction outage")
      return executePgQuery(sql, params)
    })
    try {
      await recordSubmissionUpload(accessRequest(abandoned, 0), {
        providerFileId: `${abandoned.submissionId}-0`, folderPath: "/client", name: "draft.pdf", sizeBytes: 100,
      })
    } finally { database.query.mockImplementation(executePgQuery) }
    await pg.query("UPDATE client_submissions SET submitted_at = NOW() - INTERVAL '25 hours' WHERE id = $1", [abandoned.submissionId])
    await expect(reconcileAbandonedSubmissionNotifications()).resolves.toEqual({ published: 1, failed: 0 })

    const page = await createInboxAdapter().getInboxPage({ workspaceId: "intake/owner", recipientId: "owner", limit: 10, cursor: null })
    expect(page.items.map((item) => item.eventKey).sort()).toEqual([
      `submission.ready:${abandoned.submissionId}`,
      `submission.ready:${finalized.submissionId}`,
    ].sort())
    expect(page.items.some((item) => item.eventKey === `submission.ready:${failed.submissionId}`)).toBe(false)
  })

  it("retries a deferred atomic publication idempotently and does not replay historical rows", async () => {
    const intake = await createVerifiedIntake()
    database.query.mockImplementation(async (sql: string, params: unknown[] = []) => {
      if (sql.includes("notifbox_private.publish_submission_ready")) throw new Error("simulated notification transaction outage")
      return executePgQuery(sql, params)
    })
    try {
      for (const [index, file] of intakeBody.files.entries()) await recordSubmissionUpload(accessRequest(intake, index), {
        providerFileId: `${intake.submissionId}-${index}`, folderPath: "/client", name: file.name, sizeBytes: file.size,
      })
      await finalizeSubmissionIntake(intake)
    } finally { database.query.mockImplementation(executePgQuery) }

    expect((await pg.query("SELECT ready_notification_delivered_at FROM client_submissions WHERE id = $1", [intake.submissionId])).rows[0])
      .toEqual({ ready_notification_delivered_at: null })
    await expect(publishPendingSubmissionNotifications({ submissionId: intake.submissionId })).resolves.toEqual({ published: 1, failed: 0 })
    await pg.query("UPDATE client_submissions SET ready_notification_delivered_at = NULL WHERE id = $1", [intake.submissionId])
    await expect(publishPendingSubmissionNotifications({ submissionId: intake.submissionId })).resolves.toEqual({ published: 1, failed: 0 })
    expect((await createInboxAdapter().listInbox({ workspaceId: "intake/owner", recipientId: "owner" }))).toHaveLength(1)

    await pg.query("UPDATE client_submissions SET notification_eligible = FALSE, ready_notification_delivered_at = NULL WHERE id = $1", [intake.submissionId])
    await expect(publishPendingSubmissionNotifications({ submissionId: intake.submissionId })).resolves.toEqual({ published: 0, failed: 0 })
  })

  it("rechecks delayed intents and skips converted, cleanup, expired, and reopened-pending work", async () => {
    database.query.mockImplementation(async (sql: string, params: unknown[] = []) => {
      if (sql.includes("notifbox_private.publish_submission_ready")) throw new Error("simulated notification transaction outage")
      return executePgQuery(sql, params)
    })
    try {
      const converted = await readyIntake()
      await convertClientSubmission(actor, conversion(converted.submissionId))

      const cleaning = await readyIntake()
      await pg.query("UPDATE client_submissions SET cleanup_started_at = NOW() WHERE id = $1", [cleaning.submissionId])

      const expired = await readyIntake()
      await pg.query("UPDATE client_submissions SET submitted_at = NOW() - INTERVAL '15 days' WHERE id = $1", [expired.submissionId])

      const reopened = await createVerifiedIntake()
      await recordSubmissionUpload(accessRequest(reopened, 0), {
        providerFileId: `${reopened.submissionId}-0`, folderPath: "/client", name: "draft.pdf", sizeBytes: 100,
      })
      await finalizeSubmissionIntake(reopened)
      await retrySubmissionIntake(reopened)
    } finally { database.query.mockImplementation(executePgQuery) }

    await expect(publishPendingSubmissionNotifications()).resolves.toEqual({ published: 0, failed: 0 })
    const inbox = await createInboxAdapter().listInbox({ workspaceId: "intake/owner", recipientId: "owner" })
    expect(inbox.map((item) => item.type)).toEqual(["assignment.created"])
  })

  it("keeps the submissions queue unchanged when the real inbox receipt is marked read", async () => {
    await readyIntake()
    const adapter = createInboxAdapter()
    const page = await adapter.getInboxPage({ workspaceId: "intake/owner", recipientId: "owner", limit: 10, cursor: null })
    expect(page.items).toHaveLength(1)
    expect(await countNewClientSubmissions("owner")).toBe(1)
    await expect(adapter.markRead({ workspaceId: "intake/owner", recipientId: "owner", notificationId: page.items[0].id })).resolves.toBe(true)
    expect(await adapter.getUnreadCount({ workspaceId: "intake/owner", recipientId: "owner" })).toBe(0)
    expect(await countNewClientSubmissions("owner")).toBe(1)
  })
})
