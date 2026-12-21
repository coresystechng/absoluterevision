import { workspaceMutation } from "./workspace-mutation"
import { initDb, query } from "@/lib/db"
import { toIsoDateTime } from "@/lib/date-values"
import type { Team, TeamMember, TeamRole } from "@/types"

type TeamRow = {
  id: number
  name: string
  admin_user_id: string
  role: string
  member_count: string | number
  created_at: Date | string
  updated_at: Date | string
}

type TeamMemberRow = {
  id: number
  team_id: number
  user_id: string
  email: string
  display_name: string | null
  role: string
  created_at: Date | string
}

function normalizeTeamRole(role: string): TeamRole {
  return role === "admin" ? "admin" : "member"
}

function mapTeam(row: TeamRow): Team {
  return {
    id: row.id,
    name: row.name,
    adminUserId: row.admin_user_id,
    role: normalizeTeamRole(row.role),
    memberCount: Number(row.member_count),
    createdAt: toIsoDateTime(row.created_at),
    updatedAt: toIsoDateTime(row.updated_at),
  }
}

function mapTeamMember(row: TeamMemberRow): TeamMember {
  return {
    id: row.id,
    teamId: row.team_id,
    userId: row.user_id,
    email: row.email,
    displayName: row.display_name,
    role: normalizeTeamRole(row.role),
    createdAt: toIsoDateTime(row.created_at),
  }
}

export async function getTeams(userId: string) {
  await initDb()
  const rows = await query<TeamRow>(
    `SELECT
       t.*,
       tm.role,
       COUNT(members.id) AS member_count
     FROM teams t
     JOIN team_memberships tm
       ON tm.team_id = t.id
      AND tm.user_id = $1
     LEFT JOIN team_memberships members
       ON members.team_id = t.id
     GROUP BY t.id, tm.role
     ORDER BY
       CASE tm.role WHEN 'admin' THEN 1 ELSE 2 END,
       t.created_at ASC`,
    [userId],
  )

  return rows.map(mapTeam)
}

export async function getTeamMembers(userId: string, teamId: number) {
  await initDb()
  const access = await query<{ id: number }>(
    `SELECT id
     FROM team_memberships
     WHERE team_id = $1 AND user_id = $2
     LIMIT 1`,
    [teamId, userId],
  )
  if (!access[0]) {
    throw new Error("You do not have access to this team.")
  }

  const rows = await query<TeamMemberRow>(
    `SELECT
       tm.id,
       tm.team_id,
       tm.user_id,
       u.email,
       u.display_name,
       tm.role,
       tm.created_at
     FROM team_memberships tm
     JOIN users u ON u.id = tm.user_id
     WHERE tm.team_id = $1
     ORDER BY
       CASE tm.role WHEN 'admin' THEN 1 ELSE 2 END,
       COALESCE(NULLIF(u.display_name, ''), u.email) ASC`,
    [teamId],
  )

  return rows.map(mapTeamMember)
}

export async function createTeam(userId: string, name: string) {
  const id = await workspaceMutation<number>("createTeam", { name })
  const team = (await getTeams(userId)).find(item => item.id === id)
  if (!team) throw new Error("Team could not be loaded.")
  return team
}

export function updateTeamName(_userId: string, teamId: number, name: string) {
  return workspaceMutation<void>("renameTeam", { teamId, name })
}

export function deleteTeam(_userId: string, teamId: number) {
  return workspaceMutation<number>("deleteTeam", { teamId })
}

export function addTeamMember(_userId: string, teamId: number, email: string) {
  return workspaceMutation<void>("addMember", { teamId, email })
}

export function removeTeamMember(_userId: string, teamId: number, memberUserId: string) {
  return workspaceMutation<void>("removeMember", { teamId, memberUserId })
}

export function promoteTeamMember(_userId: string, teamId: number, memberUserId: string) {
  return workspaceMutation<void>("promoteMember", { teamId, memberUserId })
}

export function demoteTeamAdmin(_userId: string, teamId: number, memberUserId: string) {
  return workspaceMutation<void>("demoteAdmin", { teamId, memberUserId })
}
