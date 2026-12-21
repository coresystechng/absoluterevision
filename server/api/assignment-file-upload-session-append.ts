import { appendDropboxUploadSession, getOwnerAccessToken } from "./dropbox.js"
import { getAccessibleAssignment, query } from "./db.js"
import { canUploadAssignmentFile } from "./files.js"
import {
  HttpError,
  getQueryParam,
  handleApiError,
  readRawBody,
  requireMethod,
  sendJson,
  type ApiRequest,
  type ApiResponse,
} from "./http.js"
import { actorIsOwner } from "./permissions.js"
import { requireVerifiedUser } from "./session.js"

const MAX_CHUNK_BYTES = 3 * 1024 * 1024

export default async function handler(req: ApiRequest, res: ApiResponse) {
  try {
    requireMethod(req, "POST")
    const { id: userId } = await requireVerifiedUser(req)

    const sessionId = getQueryParam(req, "sessionId")?.trim()
    const offset = Number(getQueryParam(req, "offset"))
    if (!sessionId) {
      throw new HttpError(400, "A Dropbox upload session ID is required.")
    }
    if (!Number.isFinite(offset) || offset < 0) {
      throw new HttpError(400, "A valid upload offset is required.")
    }

    const chunk = await readRawBody(req)
    if (chunk.byteLength <= 0 || chunk.byteLength > MAX_CHUNK_BYTES) {
      throw new HttpError(400, "Upload chunks must be between 1 byte and 3 MB.")
    }

    const sessions = await query<{ assignment_id: number; user_id: string; category: string }>(
      `SELECT assignment_id, user_id, category FROM assignment_upload_sessions WHERE session_id = $1`,
      [sessionId],
    )
    const session = sessions[0]
    if (!session || session.user_id !== userId) {
      throw new HttpError(403, "This upload session is no longer valid.")
    }
    const assignment = await getAccessibleAssignment(userId, session.assignment_id)
    if (!assignment || !canUploadAssignmentFile({
      userId,
      assigneeUserId: assignment.assignee_user_id,
      role: assignment.current_user_role,
      category: session.category,
      status: assignment.status,
      isOwner: actorIsOwner(userId),
    })) {
      throw new HttpError(403, "You can no longer upload files for this assignment.")
    }

    const accessToken = await getOwnerAccessToken()
    await appendDropboxUploadSession({
      accessToken,
      sessionId,
      offset,
      fileBytes: chunk,
    })

    sendJson(res, 200, { offset: offset + chunk.byteLength })
  } catch (error) {
    handleApiError(res, error)
  }
}
