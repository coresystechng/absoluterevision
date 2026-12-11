import { workspaceMutation } from "./workspace-mutation"
import type { AuthUser, DashboardFilterPreferences, UserProfile } from "@/types"

export async function getOrCreateUser(user: AuthUser) {
  const profile = await workspaceMutation<UserProfile>("bootstrap")
  if (profile.id !== user.id) throw new Error("Your session changed. Reload your workspace.")
  return profile
}

export function updateProfile(_userId: string, displayName: string | null) {
  return workspaceMutation<UserProfile>("profile", { displayName })
}

export function updateDashboardFilters(_userId: string, filters: DashboardFilterPreferences) {
  return workspaceMutation<UserProfile>("filters", { filters })
}

export function updateActiveTeamSelection(_userId: string, teamId: number) {
  return workspaceMutation<UserProfile>("selectTeam", { teamId })
}
