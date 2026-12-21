import { HttpError } from "./http.js"
import { addDays, formatISO } from "date-fns"

import type { WorkspaceQuery } from "./workspace-transaction.js"
import { normalizeDashboardFilters } from "../../shared/dashboard-filters.js"
import { toIsoDateTime } from "../../src/lib/date-values.js"
import type { AuthUser, DashboardFilterPreferences, UserProfile } from "../../src/types.js"

type UserRow = {
  id: string
  email: string
  display_name: string | null
  active_team_id: number | null
  dashboard_filter_types?: string[]
  dashboard_filter_priorities?: string[]
  dashboard_filter_statuses?: string[]
  dashboard_filter_type: string
  dashboard_filter_priority: string
  dashboard_filter_status: string
  created_at: Date | string
}

type TeamRow = {
  id: number
}

function mapUser(row: UserRow): UserProfile {
  return {
    id: row.id,
    email: row.email,
    displayName: row.display_name,
    activeTeamId: row.active_team_id,
    dashboardFilters: normalizeDashboardFilters({
      types: row.dashboard_filter_types,
      priorities: row.dashboard_filter_priorities,
      statuses: row.dashboard_filter_statuses,
      type: row.dashboard_filter_type,
      priority: row.dashboard_filter_priority,
      status: row.dashboard_filter_status,
    }),
    createdAt: toIsoDateTime(row.created_at),
  }
}

function getDefaultTeamName(user: Pick<AuthUser, "email" | "displayName">) {
  return `${user.displayName?.trim() || user.email.split("@")[0] || "My"}'s Team`
}

export function workspaceUsers(query: WorkspaceQuery) {
  async function getOrCreateDefaultTeam(user: AuthUser) {
    const membership = await query<TeamRow>(
      `SELECT team_id AS id FROM team_memberships WHERE user_id = $1 ORDER BY id ASC LIMIT 1`,
      [user.id],
    )
    if (membership[0]) return membership[0].id
    const existing = await query<TeamRow>(
      "SELECT id FROM teams WHERE admin_user_id = $1 ORDER BY id ASC LIMIT 1",
      [user.id],
    )
    if (existing[0]) {
      await query(
        `INSERT INTO team_memberships (team_id, user_id, role)
         VALUES ($1, $2, 'admin')
         ON CONFLICT (team_id, user_id) DO NOTHING`,
        [existing[0].id, user.id],
      )
      return existing[0].id
    }

    const inserted = await query<TeamRow>(
      `INSERT INTO teams (name, admin_user_id)
       VALUES ($1, $2)
       RETURNING id`,
      [getDefaultTeamName(user), user.id],
    )
    const teamId = inserted[0].id
    await query(
      `INSERT INTO team_memberships (team_id, user_id, role)
       VALUES ($1, $2, 'admin')
       ON CONFLICT (team_id, user_id) DO NOTHING`,
      [teamId, user.id],
    )
    return teamId
  }

  async function ensureActiveTeamSelection(userId: string, defaultTeamId: number) {
    const rows = await query<UserRow>(
      `UPDATE users
       SET active_team_id = CASE
         WHEN EXISTS (
           SELECT 1
           FROM team_memberships
           WHERE team_memberships.user_id = $1
             AND team_memberships.team_id = users.active_team_id
         ) THEN active_team_id
         ELSE $2
       END
       WHERE id = $1
       RETURNING *`,
      [userId, defaultTeamId],
    )
    return rows[0]
  }

  async function seedAssignments(userId: string, teamId: number) {
    const today = new Date()
    await query(
      `INSERT INTO assignments
        (user_id, team_id, assignee_user_id, title, category, priority, status, progress_stage, due_date, progress, notes)
       VALUES
        ($1, $2, $1, 'Outline research essay', 'Copywriting', 'high', 'ongoing', 'first-draft', $3, 50, 'Draft thesis and source list before the next study session.'),
        ($1, $2, $1, 'Complete calculus problem set', 'Assignment', 'medium', 'not-started', 'brief-analysis', $4, 0, 'Focus on integration by parts and applications.'),
        ($1, $2, $1, 'Review biology flashcards', 'Assignment', 'low', 'completed', 'final-review', $5, 100, 'Photosynthesis and cell respiration review complete.')`,
      [
        userId,
        teamId,
        formatISO(addDays(today, 2), { representation: "date" }),
        formatISO(addDays(today, 5), { representation: "date" }),
        formatISO(addDays(today, -1), { representation: "date" }),
      ],
    )
  }

  async function getOrCreateUser(user: AuthUser) {
    try {
      const inserted = await query<UserRow>(
        `INSERT INTO users (id, email, display_name)
         VALUES ($1, $2, $3)
         ON CONFLICT (id) DO NOTHING
         RETURNING *`,
        [user.id, user.email, user.displayName],
      )

      const defaultTeamId = await getOrCreateDefaultTeam(user)

      if (inserted.length > 0) {
        const teamId = defaultTeamId
        await seedAssignments(user.id, teamId)
        return mapUser(await ensureActiveTeamSelection(user.id, defaultTeamId))
      }

      return mapUser(await ensureActiveTeamSelection(user.id, defaultTeamId))
    } catch (error) {
      console.error("Failed to get or create user", error)
      throw error
    }
  }

  async function updateProfile(userId: string, displayName: string | null) {
    try {
      const rows = await query<UserRow>(
        `UPDATE users
         SET display_name = $2
         WHERE id = $1
         RETURNING *`,
        [userId, displayName?.trim() || null],
      )
      return mapUser(rows[0])
    } catch (error) {
      console.error("Failed to update profile", error)
      throw error
    }
  }

  async function updateDashboardFilters(
    userId: string,
    filters: DashboardFilterPreferences,
  ) {
    try {
      const normalized = normalizeDashboardFilters(filters)
      const rows = await query<UserRow>(
        `UPDATE users
         SET dashboard_filter_types = $2,
             dashboard_filter_priorities = $3,
             dashboard_filter_statuses = $4,
             dashboard_filter_type = $5,
             dashboard_filter_priority = $6,
             dashboard_filter_status = $7
         WHERE id = $1
         RETURNING *`,
        [
          userId,
          normalized.types,
          normalized.priorities,
          normalized.statuses,
          normalized.types.length === 1 ? normalized.types[0] : "all",
          normalized.priorities.length === 1 ? normalized.priorities[0] : "all",
          normalized.statuses.length === 1 ? normalized.statuses[0] : "all",
        ],
      )
      return mapUser(rows[0])
    } catch (error) {
      console.error("Failed to update dashboard filters", error)
      throw error
    }
  }

  async function updateActiveTeamSelection(userId: string, teamId: number) {
    if (!Number.isInteger(teamId) || teamId <= 0) {
      throw new HttpError(400, "Select a valid team.")
    }

    try {
      const rows = await query<UserRow>(
        `UPDATE users
         SET active_team_id = $2
         WHERE id = $1
           AND EXISTS (
             SELECT 1
             FROM team_memberships
             WHERE team_memberships.user_id = $1
               AND team_memberships.team_id = $2
           )
         RETURNING *`,
        [userId, teamId],
      )

      if (!rows[0]) {
        throw new HttpError(403, "You can only select a team you belong to.")
      }

      return mapUser(rows[0])
    } catch (error) {
      console.error("Failed to update active team", error)
      throw error
    }
  }

  return { getOrCreateUser, updateProfile, updateDashboardFilters, updateActiveTeamSelection }
}
