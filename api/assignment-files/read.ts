import { Readable, Transform } from "node:stream"
import { pipeline } from "node:stream/promises"
import { getAssignmentFile } from "../../server/api/db.js"
import { getDropboxFileContent, getOwnerAccessToken } from "../../server/api/dropbox.js"
import { canDownloadAssignmentFile } from "../../server/api/files.js"
import { getQueryParam, handleApiError, HttpError, requireMethod, type ApiRequest, type ApiResponse } from "../../server/api/http.js"
import { requireVerifiedUser } from "../../server/api/session.js"
import { getReaderFormat, maxReaderBytes } from "../../shared/file-reader.js"

export default async function handler(req: ApiRequest, res: ApiResponse) {
  const controller = new AbortController()
  const disconnect = () => { if (!res.writableFinished) controller.abort() }
  res.on("close", disconnect)
  res.setHeader("Cache-Control", "private, no-store")
  try {
    requireMethod(req, "GET")
    const { id: userId } = await requireVerifiedUser(req)
    const fileId = Number(getQueryParam(req, "fileId"))
    if (!Number.isSafeInteger(fileId) || fileId <= 0) throw new HttpError(400, "A valid file ID is required.")
    const file = await getAssignmentFile(userId, fileId)
    if (!file || file.status === "deleted") throw new HttpError(404, "File not found.")
    if (!canDownloadAssignmentFile({ userId, assigneeUserId: file.assignee_user_id ?? null, role: file.current_user_role })) {
      throw new HttpError(403, "Only team admins or the assignee can read this file.")
    }
    if (file.status !== "ready") throw new HttpError(409, "This file is not ready to read yet.")
    if (!getReaderFormat(file.name)) throw new HttpError(415, "The reader supports PDF, DOCX, and PPTX files.")
    if (Number(file.size_bytes) > maxReaderBytes) throw new HttpError(413, "The reader supports files up to 25 MB. Download this file to open it.")
    const content = await getDropboxFileContent(await getOwnerAccessToken(), file.provider_file_id, controller.signal)
    if (Number(content.headers.get("content-length")) > maxReaderBytes) {
      await content.body?.cancel()
      throw new HttpError(413, "This file is too large to read in the app.")
    }
    if (!content.body) throw new HttpError(502, "The file could not be loaded.")
    // Never serve uploaded HTML under the application's origin. The client parses
    // these bytes with the appropriate reader; the original is never navigated to.
    res.setHeader("Content-Type", "application/octet-stream")
    res.setHeader("Content-Disposition", "attachment")
    res.setHeader("X-Content-Type-Options", "nosniff")
    let bytes = 0
    const limit = new Transform({ transform(chunk: Buffer, _encoding, callback) {
      bytes += chunk.length
      callback(bytes > maxReaderBytes ? new Error("Reader size limit exceeded") : null, chunk)
    } })
    await pipeline(Readable.fromWeb(content.body as Parameters<typeof Readable.fromWeb>[0]), limit, res)
  } catch (error) {
    if (res.headersSent || res.destroyed) { if (!res.destroyed) res.destroy(); return }
    handleApiError(res, error)
  } finally {
    controller.abort()
    res.off("close", disconnect)
  }
}
