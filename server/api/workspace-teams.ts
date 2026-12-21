import { HttpError } from "./http.js"
import { actorIsOwner, configuredOwnerUserId } from "./permissions.js"
import type { WorkspaceQuery } from "./workspace-transaction.js"

type UserRow = { id: string }

export function workspaceTeams(query: WorkspaceQuery) {
  async function requireTeamAdmin(userId: string, teamId: number) {
    const rows = await query<{ id: number }>(
      `SELECT tm.id
       FROM team_memberships tm
       WHERE tm.team_id = $1
         AND tm.user_id = $2
         AND tm.role = 'admin'
       LIMIT 1 FOR SHARE`,
      [teamId, userId],
    )

    if (!rows[0] && !actorIsOwner(userId)) {
      throw new HttpError(403, "Only team admins can manage team members.")
    }
  }

  async function createTeam(userId: string, name: string) {
    const normalizedName = name.trim()
    if (!normalizedName) {
      throw new HttpError(400, "Team name is required.")
    }

    const inserted = await query<{ id: number }>(
      `INSERT INTO teams (name, admin_user_id)
       VALUES ($1, $2)
       RETURNING id`,
      [normalizedName, userId],
    )
    const teamId = inserted[0].id
    await query(
      `INSERT INTO team_memberships (team_id, user_id, role)
       VALUES ($1, $2, 'admin')
       ON CONFLICT (team_id, user_id) DO UPDATE
       SET role = 'admin'`,
      [teamId, userId],
    )

    return teamId
  }

  async function updateTeamName(userId: string, teamId: number, name: string) {
    await requireTeamAdmin(userId, teamId)
    const normalizedName = name.trim()
    if (!normalizedName) {
      throw new HttpError(400, "Team name is required.")
    }

    await query(
      `UPDATE teams
       SET name = $2,
           updated_at = NOW()
       WHERE id = $1`,
      [teamId, normalizedName],
    )
  }

  async function deleteTeam(userId: string, teamId: number) {
    if (!actorIsOwner(userId)) {
      throw new HttpError(403, "Only the workspace owner can delete a team.")
    }
    await requireTeamAdmin(userId, teamId)

    const remainingTeams = await query<{ team_id: number }>(
      `SELECT team_id
       FROM team_memberships
       WHERE user_id = $1
         AND team_id <> $2
       ORDER BY created_at ASC
       LIMIT 1`,
      [userId, teamId],
    )
    const nextTeamId = remainingTeams[0]?.team_id
    if (!nextTeamId) {
      throw new HttpError(400, "Create another team before deleting your only workspace.")
    }

    await query(
      `UPDATE users
       SET active_team_id = NULL
       WHERE active_team_id = $1`,
      [teamId],
    )
    await query(
      `DELETE FROM teams
       WHERE id = $1
         AND admin_user_id = $2`,
      [teamId, userId],
    )
    await query(
      `UPDATE users
       SET active_team_id = $2
       WHERE id = $1`,
      [userId, nextTeamId],
    )

    return nextTeamId
  }

  async function addTeamMember(userId: string, teamId: number, email: string) {
    await requireTeamAdmin(userId, teamId)
    const normalizedEmail = email.trim().toLowerCase()
    if (!normalizedEmail) {
      throw new HttpError(400, "Member email is required.")
    }

    const users = await query<UserRow>(
      "SELECT id FROM users WHERE LOWER(email) = $1 LIMIT 1",
      [normalizedEmail],
    )
    const member = users[0]
    if (!member) {
      throw new HttpError(400, "That user needs to sign in once before they can be added to a team.")
    }

    await query(
      `INSERT INTO team_memberships (team_id, user_id, role)
       VALUES ($1, $2, 'member')
       ON CONFLICT (team_id, user_id) DO UPDATE
       SET role = CASE
         WHEN team_memberships.role = 'admin' THEN team_memberships.role
         ELSE 'member'
       END`,
      [teamId, member.id],
    )
  }

  async function removeTeamMember(userId: string, teamId: number, memberUserId: string) {
    await requireTeamAdmin(userId, teamId)
    if (memberUserId === userId) {
      throw new HttpError(400, "You cannot remove yourself from a team you administer.")
    }
    if (memberUserId === configuredOwnerUserId()) {
      throw new HttpError(400, "The workspace owner cannot be removed from a team.")
    }

    await query(
      `UPDATE assignments
       SET assignee_user_id = $2,
           updated_at = NOW()
       WHERE team_id = $1
         AND assignee_user_id = $3`,
      [teamId, userId, memberUserId],
    )
    await query(
      `DELETE FROM team_memberships
       WHERE team_id = $1
         AND user_id = $2
         AND role <> 'admin'`,
      [teamId, memberUserId],
    )
  }

  async function setMemberRole(userId: string, teamId: number, memberUserId: string, role: "admin" | "member") {
    if (!actorIsOwner(userId)) {
      throw new HttpError(403, "Only the workspace owner can change administrative roles.")
    }
    if (memberUserId === configuredOwnerUserId() && role !== "admin") {
      throw new HttpError(400, "The workspace owner cannot be demoted.")
    }
    const membership = await query<{ role: string }>(
      "SELECT role FROM team_memberships WHERE team_id = $1 AND user_id = $2 LIMIT 1",
      [teamId, memberUserId],
    )
    if (!membership[0]) throw new HttpError(404, "That person is not a member of this team.")
    if (role === "member") {
      const admins = await query<{ count: string }>(
        "SELECT COUNT(*)::text AS count FROM team_memberships WHERE team_id = $1 AND role = 'admin'",
        [teamId],
      )
      if (Number(admins[0]?.count ?? 0) <= 1) {
        throw new HttpError(400, "Keep at least one team admin to avoid an administrative lockout.")
      }
    }
    await query(
      "UPDATE team_memberships SET role = $3 WHERE team_id = $1 AND user_id = $2",
      [teamId, memberUserId, role],
    )
  }

  return { createTeam, updateTeamName, deleteTeam, addTeamMember, removeTeamMember, setMemberRole }
}
