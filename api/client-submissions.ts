import { countNewClientSubmissions, convertClientSubmission, getSubmissionDownloadFile, getSubmissionFile, listClientSubmissions } from "../server/api/client-submissions.js"
import { getDropboxTemporaryLink, getOwnerAccessToken } from "../server/api/dropbox.js"
import { HttpError, getQueryParam, handleApiError, readJsonBody, sendJson, type ApiRequest, type ApiResponse } from "../server/api/http.js"
import { requireVerifiedUser } from "../server/api/session.js"

export default async function handler(req: ApiRequest, res: ApiResponse) {
  res.setHeader("Cache-Control", "no-store, max-age=0")
  try {
    const subroute = getQueryParam(req, "subroute")
    if (subroute === "workspace") {
      const { handleWorkspaceMutation } = await import("../server/api/workspace-handler.js")
      await handleWorkspaceMutation(req, res)
      return
    }
    if (subroute === "notifications") {
      const { handleNotificationsRequest } = await import("../server/api/notifications.js")
      await handleNotificationsRequest(req, res)
      return
    }
    if (subroute === "intake") {
      const { default: intake } = await import("../server/routes/client-submissions/intake.js")
      await intake(req, res)
      return
    }
    if (subroute === "verify-email") {
      const { default: verifyEmail } = await import("../server/routes/client-submissions/verify-email.js")
      await verifyEmail(req, res)
      return
    }
    if (req.method !== "GET" && req.method !== "POST") throw new HttpError(405, "Use GET or POST for this endpoint.")
    const user = await requireVerifiedUser(req)
    const action = getQueryParam(req, "action")
    if (req.method === "POST") {
      const body = await readJsonBody<Record<string, unknown>>(req)
      sendJson(res, 200, { assignmentId: await convertClientSubmission(user, body) })
    } else if (action === "count") {
      sendJson(res, 200, { count: await countNewClientSubmissions(user.id) })
    } else if (action === "download") {
      const providerFileId = await getSubmissionDownloadFile(user.id, getQueryParam(req, "submissionId"), getQueryParam(req, "fileIndex"))
      const accessToken = await getOwnerAccessToken()
      sendJson(res, 200, { url: await getDropboxTemporaryLink(accessToken, providerFileId) })
    } else if (action === "read") {
      const file = await getSubmissionFile(user.id, getQueryParam(req, "submissionId"), getQueryParam(req, "fileIndex"))
      const { sendFilePreview } = await import("../server/api/file-preview.js")
      await sendFilePreview(res, file)
    } else {
      sendJson(res, 200, await listClientSubmissions(user.id, {
        search: getQueryParam(req, "search") ?? "",
        status: getQueryParam(req, "status") ?? "new",
        cursor: getQueryParam(req, "cursor"),
      }))
    }
  } catch (error) { handleApiError(res, error) }
}
