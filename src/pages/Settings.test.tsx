import { act, screen, waitFor, within } from "@testing-library/react"
import { expect, it, vi } from "vitest"
import { Link, Route, Routes, useLocation } from "react-router-dom"
import { removeAll } from "@/api/assignments"
import * as users from "@/api/users"
import * as teams from "@/api/teams"
import { Settings } from "./Settings"
import { renderWithRouter } from "@/test/render"
import { getWorkspaceGeneration, workspaceKeys } from "@/lib/workspace-cache"
vi.mock("@/api/assignments", () => ({ removeAll: vi.fn() }))
vi.mock("@/api/users", () => ({ getOrCreateUser: vi.fn(), updateProfile: vi.fn(), updateDashboardFilters: vi.fn(), updateActiveTeamSelection: vi.fn() }))
vi.mock("@/api/teams", () => ({ getTeams: vi.fn(), getTeamMembers: vi.fn() }))
vi.mock("@/components/Navbar", () => ({ Navbar: () => <nav>Navigation</nav> }))
vi.mock("@/components/SignupInvitations", () => ({ SignupInvitations: () => null }))
vi.mock("@/api/notifications", () => ({ canUseNotifications: (id: string) => id === "A" }))
const user = { id: "A", email: "a@example.com", displayName: "Alice" }
const profile = { ...user, activeTeamId: 1, dashboardFilters: { types: [], priorities: [], statuses: [] }, createdAt: "2026-01-01" }

function PreviousPage() {
  const { search, hash } = useLocation()
  return <><Link to="/settings" state={{ fromApp: true }}>Workspace settings</Link><p>{search}{hash}</p></>
}

it("returns to the previous workspace page or falls back to Dashboard on a direct visit", async () => {
  vi.mocked(users.getOrCreateUser).mockResolvedValue(profile)
  vi.mocked(teams.getTeams).mockResolvedValue([])
  vi.mocked(teams.getTeamMembers).mockResolvedValue([])
  const routes = (
    <Routes>
      <Route path="/client-submissions" element={<PreviousPage />} />
      <Route path="/settings" element={<Settings user={user} onSignOut={vi.fn()} />} />
      <Route path="/dashboard" element={<h1>Dashboard</h1>} />
    </Routes>
  )
  const visit = renderWithRouter(routes, { initialEntries: ["/client-submissions?status=converted#recent"], workspaceUser: user })
  await visit.user.click(await screen.findByRole("link", { name: "Workspace settings" }))
  await visit.user.click(await screen.findByRole("button", { name: "Back", exact: true }))
  expect(await screen.findByText("?status=converted#recent")).toBeVisible()
  visit.unmount()

  const direct = renderWithRouter(routes, { initialEntries: ["/settings"], workspaceUser: user })
  await direct.user.click(await screen.findByRole("button", { name: "Back", exact: true }))
  expect(await screen.findByRole("heading", { name: "Dashboard" })).toBeVisible()
})

it("shows the account ID as text and groups the owner's notification preferences", async () => {
  const sources: Array<string | null> = []
  const play = vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(function (this: HTMLMediaElement) {
    sources.push(this.getAttribute("src"))
    return Promise.resolve()
  })
  vi.mocked(users.getOrCreateUser).mockResolvedValue(profile)
  vi.mocked(teams.getTeams).mockResolvedValue([])
  vi.mocked(teams.getTeamMembers).mockResolvedValue([])
  try {
    const settings = <Settings user={user} onSignOut={vi.fn()} />
    const { user: interaction, unmount } = renderWithRouter(settings, { workspaceUser: user })
    await screen.findByText("Account ID")
    expect(screen.queryByRole("textbox", { name: "Account ID" })).not.toBeInTheDocument()
    expect(screen.getByText("Notifications", { exact: true })).toBeInTheDocument()
    expect(screen.getByText("Browser push", { exact: true })).toBeInTheDocument()
    const soundSwitch = screen.getByRole("switch", { name: "Notification sound" })
    const soundChoice = screen.getByRole("combobox", { name: "Sound" })
    expect(soundSwitch).not.toBeChecked()
    expect(soundChoice).toHaveValue("notification-pop")
    expect(within(soundChoice).getAllByRole("option")).toHaveLength(5)

    await interaction.selectOptions(soundChoice, "confirmation-003")
    expect(soundSwitch).not.toBeChecked()
    await interaction.click(screen.getByRole("button", { name: "Preview sound" }))
    expect(sources).toEqual(["/confirmation-003.mp3"])

    await interaction.click(soundSwitch)
    expect(soundSwitch).toBeChecked()
    expect(window.localStorage.getItem("absolute-revision:notification-sound:A")).toBe("on")
    expect(sources).toEqual(["/confirmation-003.mp3", "/confirmation-003.mp3"])
    await interaction.click(soundSwitch)
    expect(soundSwitch).not.toBeChecked()

    unmount()
    renderWithRouter(settings, { workspaceUser: user })
    expect(await screen.findByRole("combobox", { name: "Sound" })).toHaveValue("confirmation-003")
    expect(screen.getByRole("switch", { name: "Notification sound" })).not.toBeChecked()
  } finally {
    play.mockRestore()
  }
})
it("keeps unsaved profile drafts when background profile changes", async () => {
  vi.mocked(users.getOrCreateUser).mockResolvedValue(profile)
  vi.mocked(teams.getTeams).mockResolvedValue([])
  vi.mocked(teams.getTeamMembers).mockResolvedValue([])
  const { user: interaction } = renderWithRouter(<Settings user={user} onSignOut={vi.fn()} />, { workspaceUser: user })
  const input = await screen.findByLabelText("Display name")
  await interaction.clear(input)
  await interaction.type(input, "Unsaved draft")
  getWorkspaceGeneration()!.client.setQueryData(workspaceKeys.profile(user.id), { ...profile, displayName: "Background value" })
  await waitFor(() => expect(input).toHaveValue("Unsaved draft"))
})

it("bulk removal purges both administered teams and preserves member-only cache", async () => {
  vi.mocked(users.getOrCreateUser).mockResolvedValue(profile)
  vi.mocked(removeAll).mockResolvedValue(undefined)
  const team = { id: 1, name: "Admin 1", adminUserId: "A", role: "admin" as const, memberCount: 1, createdAt: "2026-01-01", updatedAt: "2026-01-01" }
  vi.mocked(teams.getTeams).mockResolvedValue([team, { ...team, id: 2, name: "Admin 2" }, { ...team, id: 3, role: "member", adminUserId: "Other" }])
  vi.mocked(teams.getTeamMembers).mockResolvedValue([])
  const { user: interaction } = renderWithRouter(<Settings user={user} onSignOut={vi.fn()} />, { workspaceUser: user })
  await screen.findByLabelText("Display name")
  const client = getWorkspaceGeneration()!.client
  await act(async () => { await client.refetchQueries({ queryKey: workspaceKeys.teams("A") }) })
  for (const id of [1, 2, 3]) client.setQueryData(workspaceKeys.assignments("A", id), [{ id, teamId: id, title: `Team ${id}` }])
  await interaction.click(screen.getByRole("button", { name: "Delete all assignments" }))
  await interaction.click(screen.getByRole("button", { name: "Delete all" }))
  await waitFor(() => expect(client.getQueryData(workspaceKeys.assignments("A", 1))).toBeUndefined())
  expect(client.getQueryData(workspaceKeys.assignments("A", 2))).toBeUndefined()
  expect(client.getQueryData(workspaceKeys.assignments("A", 3))).toEqual([{ id: 3, teamId: 3, title: "Team 3" }])
  expect(removeAll).toHaveBeenCalledWith("A")
})
