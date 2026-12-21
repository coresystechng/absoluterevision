import { getAssignmentFile } from "../../api/db.js"
import { sendFilePreview } from "../../api/file-preview.js"
import { canDownloadAssignmentFile } from "../../api/files.js"
import { actorIsOwner } from "../../api/permissions.js"
import { getQueryParam, handleApiError, HttpError, requireMethod, type ApiRequest, type ApiResponse } from "../../api/http.js"
import { requireVerifiedUser } from "../../api/session.js"

export default async function handler(req: ApiRequest, res: ApiResponse) {
  res.setHeader("Cache-Control", "private, no-store")
  try {
    requireMethod(req, "GET")
    const { id: userId } = await requireVerifiedUser(req)
    const fileId = Number(getQueryParam(req, "fileId"))
    if (!Number.isSafeInteger(fileId) || fileId <= 0) throw new HttpError(400, "A valid file ID is required.")
    const file = await getAssignmentFile(userId, fileId)
    if (!file || file.status === "deleted") throw new HttpError(404, "File not found.")
    if (!canDownloadAssignmentFile({ userId, assigneeUserId: file.assignee_user_id ?? null, role: file.current_user_role, isOwner: actorIsOwner(userId) })) {
      throw new HttpError(403, "Only team admins or the assignee can read this file.")
    }
    if (file.status !== "ready") throw new HttpError(409, "This file is not ready to read yet.")
    await sendFilePreview(res, { name: file.name, sizeBytes: Number(file.size_bytes), providerFileId: file.provider_file_id })
  } catch (error) {
    handleApiError(res, error)
  }
}
