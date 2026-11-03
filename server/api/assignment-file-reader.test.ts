import { PassThrough } from "node:stream"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { HttpError } from "./http.js"

const mocks = vi.hoisted(() => ({ requireVerifiedUser: vi.fn(), getAssignmentFile: vi.fn(), getOwnerAccessToken: vi.fn(), getDropboxFileContent: vi.fn() }))
vi.mock("./session.js", () => mocks)
vi.mock("./db.js", () => mocks)
vi.mock("./dropbox.js", () => mocks)
import handler from "../../api/assignment-files/download.js"

function response() {
  const res = Object.assign(new PassThrough(), { status: vi.fn().mockReturnThis(), json: vi.fn(), setHeader: vi.fn(), headersSent: false })
  const chunks: Buffer[] = []
  res.on("data", (chunk: Buffer) => chunks.push(chunk))
  return { res, chunks }
}
const request = (fileId = "1") => ({ method: "GET", headers: {}, query: { fileId, operation: "read" } })
beforeEach(() => {
  vi.resetAllMocks()
  mocks.requireVerifiedUser.mockResolvedValue({ id: "u" })
  mocks.getAssignmentFile.mockResolvedValue({ name: "sample.pdf", size_bytes: 10, provider_file_id: "id:abc", assignee_user_id: "u", current_user_role: "member", status: "ready" })
  mocks.getOwnerAccessToken.mockResolvedValue("token")
  mocks.getDropboxFileContent.mockResolvedValue(new Response("%PDF-test"))
})
describe("assignment reader access", () => {
  it("streams bytes for the verified assignee without exposing storage credentials", async () => {
    const { res, chunks } = response()
    await handler(request() as never, res as never)
    expect(mocks.getAssignmentFile).toHaveBeenCalledWith("u", 1)
    expect(Buffer.concat(chunks).toString()).toBe("%PDF-test")
    expect(res.setHeader).toHaveBeenCalledWith("Cache-Control", "private, no-store")
  })
  it.each(["0", "-1", "invalid", "1.5"])("rejects invalid IDs: %s", async (id) => {
    const { res } = response()
    await handler(request(id) as never, res as never)
    expect(res.status).toHaveBeenCalledWith(400)
    expect(mocks.getDropboxFileContent).not.toHaveBeenCalled()
  })
  it("requires a verified session", async () => {
    mocks.requireVerifiedUser.mockRejectedValue(new HttpError(401, "Sign in"))
    const { res } = response()
    await handler(request() as never, res as never)
    expect(res.status).toHaveBeenCalledWith(401)
    expect(mocks.getAssignmentFile).not.toHaveBeenCalled()
  })
  it.each([
    [{ assignee_user_id: "other" }, 403],
    [{ status: "deleted" }, 404],
    [{ status: "uploading" }, 409],
    [{ name: "file.html" }, 415],
    [{ size_bytes: 30 * 1024 * 1024 }, 413],
  ])("rejects inaccessible or unsupported files before contacting storage", async (changes, status) => {
    mocks.getAssignmentFile.mockResolvedValue({ ...(await mocks.getAssignmentFile()), ...changes })
    const { res } = response()
    await handler(request() as never, res as never)
    expect(res.status).toHaveBeenCalledWith(status)
    expect(mocks.getDropboxFileContent).not.toHaveBeenCalled()
  })
})
