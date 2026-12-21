import { normalizeDashboardFilters } from "../../shared/dashboard-filters.js"
import { HttpError, readJsonBody, requireMethod, sendJson, type ApiRequest, type ApiResponse } from "./http.js"
import { requireVerifiedUser } from "./session.js"
import { initNotifboxDb } from "./notifications.js"
import { workspaceUsers } from "./workspace-users.js"
import { workspaceTeams } from "./workspace-teams.js"
import { withWorkspaceTransaction } from "./workspace-transaction.js"

export async function handleWorkspaceMutation(req: ApiRequest, res: ApiResponse) {
  requireMethod(req, "POST")
  const user = await requireVerifiedUser(req)
  const body = await readJsonBody(req)
  function teamId() {
    if (typeof body.teamId !== "number" || !Number.isSafeInteger(body.teamId) || body.teamId < 1) throw new HttpError(400, "Select a valid team.")
    return body.teamId
  }
  function text(key: string) {
    const value = body[key]
    if (typeof value !== "string" || !value.trim()) throw new HttpError(400, "A workspace field is missing.")
    return value.trim()
  }
  await initNotifboxDb()
  const value = await withWorkspaceTransaction(async query => {
    const users = workspaceUsers(query)
    const teams = workspaceTeams(query)
    switch (body.action) {
      case "bootstrap":
        await query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [user.id])
        return users.getOrCreateUser({ id: user.id, email: user.email, displayName: user.name })
      case "profile": return users.updateProfile(user.id, typeof body.displayName === "string" ? body.displayName : null)
      case "filters": {
        if (!body.filters || typeof body.filters !== "object" || Array.isArray(body.filters)) throw new HttpError(400, "Invalid filters.")
        return users.updateDashboardFilters(user.id, normalizeDashboardFilters(body.filters))
      }
      case "selectTeam": return users.updateActiveTeamSelection(user.id, teamId())
      case "createTeam": return teams.createTeam(user.id, text("name"))
      case "renameTeam": return teams.updateTeamName(user.id, teamId(), text("name"))
      case "deleteTeam": return teams.deleteTeam(user.id, teamId())
      case "addMember": return teams.addTeamMember(user.id, teamId(), text("email"))
      case "removeMember": return teams.removeTeamMember(user.id, teamId(), text("memberUserId"))
      case "promoteMember": return teams.setMemberRole(user.id, teamId(), text("memberUserId"), "admin")
      case "demoteAdmin": return teams.setMemberRole(user.id, teamId(), text("memberUserId"), "member")
      default: throw new HttpError(400, "Unknown workspace action.")
    }
  })
  sendJson(res, 200, { value: value ?? null })
}
