import {
  addAssignmentActivity,
  getAssignmentFile,
  getAccessibleAssignment,
  listAssignmentFiles,
  markAssignmentFileDeleted,
} from "../server/api/db.js"
import { deleteDropboxFile, getOwnerAccessToken } from "../server/api/dropbox.js"
import {
  HttpError,
  getActorName,
  getQueryParam,
  handleApiError,
  sendJson,
  type ApiRequest,
  type ApiResponse,
} from "../server/api/http.js"
import { mapAssignmentFile } from "../server/api/responses.js"
import { requireVerifiedUser } from "../server/api/session.js"
import { actorIsOwner, permissionActor } from "../server/api/permissions.js"
import { canDeleteFile } from "../shared/permissions.js"

async function handleGet(req: ApiRequest, res: ApiResponse, userId: string) {
  const assignmentId = Number(getQueryParam(req, "assignmentId"))
  if (!Number.isInteger(assignmentId)) {
    throw new HttpError(400, "A valid assignment ID is required.")
  }

  const assignment = await getAccessibleAssignment(userId, assignmentId)
  if (!assignment) {
    throw new HttpError(404, "Assignment not found.")
  }
  if (assignment.current_user_role !== "admin" && assignment.assignee_user_id !== userId && !actorIsOwner(userId)) {
    throw new HttpError(403, "Only team admins or the current assignee can view these files.")
  }

  const files = await listAssignmentFiles(userId, assignmentId)
  sendJson(res, 200, { files: files.map(mapAssignmentFile) })
}

async function handleDelete(req: ApiRequest, res: ApiResponse, userId: string) {
  const fileId = Number(getQueryParam(req, "fileId"))
  if (!Number.isInteger(fileId)) {
    throw new HttpError(400, "A valid file ID is required.")
  }

  const file = await getAssignmentFile(userId, fileId)
  if (!file) {
    throw new HttpError(404, "File not found.")
  }
  const actor = permissionActor({
    userId,
    role: file.current_user_role,
    assigneeUserId: file.assignee_user_id,
    status: file.assignment_status ?? "ongoing",
    reviewState: file.review_state,
  })
  if (!canDeleteFile({ ...actor, isOwner: actorIsOwner(userId) }, { userId: file.user_id, category: file.category })) {
    throw new HttpError(403, "You can only remove eligible files you uploaded before review.")
  }

  const accessToken = await getOwnerAccessToken()
  await deleteDropboxFile(accessToken, file.provider_file_id)
  await markAssignmentFileDeleted(userId, fileId)
  const actorName = getActorName(req)
  await addAssignmentActivity({
    assignmentId: file.assignment_id,
    userId,
    actorName,
    message: `${actorName} removed ${file.name} from assignment files`,
  })

  sendJson(res, 200, { ok: true })
}

export default async function handler(req: ApiRequest, res: ApiResponse) {
  try {
    const { id: userId } = await requireVerifiedUser(req)

    if (req.method === "GET") {
      await handleGet(req, res, userId)
      return
    }

    if (req.method === "DELETE") {
      await handleDelete(req, res, userId)
      return
    }

    throw new HttpError(405, "Use GET or DELETE for this endpoint.")
  } catch (error) {
    handleApiError(res, error)
  }
}
