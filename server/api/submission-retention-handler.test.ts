import { beforeEach, describe, expect, it, vi } from "vitest"
const mocks = vi.hoisted(() => ({ cleanupExpiredSubmissions: vi.fn() }))
const fileOutbox = vi.hoisted(() => ({ publishPendingAssignmentFileNotifications: vi.fn() }))
vi.mock("./assignment-file-notifications.js", () => fileOutbox)
const notificationMocks = vi.hoisted(() => ({ maintainSubmissionNotifications: vi.fn() }))
const emailMocks = vi.hoisted(() => ({ drainAssignmentEmail: vi.fn() }))
vi.mock("./submission-retention.js", () => mocks)
vi.mock("./submission-notifications.js", () => notificationMocks)
vi.mock("./assignment-email.js", () => emailMocks)
import handler from "../../api/cron/submission-retention.js"

const response = () => ({ setHeader: vi.fn(), status: vi.fn().mockReturnThis(), json: vi.fn() })
const assignmentEmail = { sent: 1, skipped: 0, failed: 0, retry: 0 }
beforeEach(() => {
  fileOutbox.publishPendingAssignmentFileNotifications.mockReset().mockResolvedValue(2)
  vi.stubEnv("CRON_SECRET", "test-cron-secret")
  mocks.cleanupExpiredSubmissions.mockReset().mockResolvedValue({ deleted: 2, failed: 0 })
  notificationMocks.maintainSubmissionNotifications.mockReset().mockResolvedValue({ published: 0, failed: 0 })
  emailMocks.drainAssignmentEmail.mockReset().mockResolvedValue(assignmentEmail)
})

describe("protected retention job", () => {
  it("rejects missing and invalid credentials before deleting storage", async () => {
    for (const authorization of [undefined, "Bearer invalid", "Bearer test-cron-secret-extra"]) {
      const res = response()
      await handler({ method: "GET", headers: { authorization } } as never, res as never)
      expect(res.status).toHaveBeenCalledWith(401)
    }
    expect(mocks.cleanupExpiredSubmissions).not.toHaveBeenCalled()
    expect(fileOutbox.publishPendingAssignmentFileNotifications).not.toHaveBeenCalled()
    expect(emailMocks.drainAssignmentEmail).not.toHaveBeenCalled()
  })
  it("runs with a valid secret and surfaces deletion failures for monitoring", async () => {
    for (const failed of [0, 1]) {
      mocks.cleanupExpiredSubmissions.mockResolvedValue({ deleted: 2, failed })
      const res = response()
      await handler({ method: "GET", headers: { authorization: "Bearer test-cron-secret" } } as never, res as never)
      expect(res.status).toHaveBeenCalledWith(failed ? 503 : 200)
      expect(res.json).toHaveBeenCalledWith({ deleted: 2, failed, notifications: { published: 0, failed: 0 }, assignmentFileNotifications: { published: 2, failed: 0 }, assignmentEmail })
    }
  })
  it("reconciles and retries notifications before cleanup, without skipping cleanup when notification maintenance fails", async () => {
    notificationMocks.maintainSubmissionNotifications.mockRejectedValueOnce(new Error("database unavailable"))
    const log = vi.spyOn(console, "error").mockImplementation(() => {})
    const res = response()
    try {
      await handler({ method: "GET", headers: { authorization: "Bearer test-cron-secret" } } as never, res as never)
      expect(notificationMocks.maintainSubmissionNotifications).toHaveBeenCalledOnce()
      expect(mocks.cleanupExpiredSubmissions).toHaveBeenCalledOnce()
      expect(res.status).toHaveBeenCalledWith(503)
      expect(res.json).toHaveBeenCalledWith({ deleted: 2, failed: 0, notifications: { published: 0, failed: 1 }, assignmentFileNotifications: { published: 2, failed: 0 }, assignmentEmail })
    } finally { log.mockRestore() }
  })
})
