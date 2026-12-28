import { render, screen, waitFor, within } from "@testing-library/react"
import { createMemoryRouter, RouterProvider } from "react-router-dom"
import { beforeEach, describe, expect, it, vi } from "vitest"

import * as assignmentApi from "@/api/assignments"
import { WorkspaceProvider } from "@/components/WorkspaceProvider"
import { disposeWorkspace } from "@/lib/workspace-cache"
import { AssignmentView } from "@/pages/AssignmentView"
import type { Assignment, AuthUser } from "@/types"

vi.mock("@/api/assignments", () => ({
  getById: vi.fn(), getActivities: vi.fn(), update: vi.fn(), updateStatus: vi.fn(), updateProgressStage: vi.fn(), remove: vi.fn(),
}))
vi.mock("@/api/users", () => ({ getOrCreateUser: vi.fn().mockResolvedValue({ id: "user-1", email: "user@example.com", displayName: "User", activeTeamId: 1, dashboardFilters: { types: [], priorities: [], statuses: [] }, createdAt: "2026-01-01" }) }))
vi.mock("@/hooks/useTeams", () => ({ useTeams: () => ({ members: [] }) }))
vi.mock("@/components/Navbar", () => ({ Navbar: () => <nav>Navigation</nav> }))
vi.mock("@/components/AssignmentFiles", () => ({ AssignmentFiles: () => <div>Files section</div> }))
vi.mock("@/components/AssignmentDialog", () => ({ AssignmentDialog: () => null }))
vi.mock("@/components/assignment-detail/AssignmentCollaborationPanel", () => ({ AssignmentCollaborationPanel: () => <div>Collaboration section</div> }))
vi.mock("@/api/notifications", () => ({ isNotificationsOwner: () => false }))

const getById = vi.mocked(assignmentApi.getById)
const getActivities = vi.mocked(assignmentApi.getActivities)
const user: AuthUser = { id: "user-1", email: "user@example.com", displayName: "User Example" }
const assignment: Assignment = {
  id: 42, trackingCode: "AR-111111-222222-333333-902AF8", userId: user.id, teamId: 1, teamName: "Team",
  currentUserRole: "admin", assigneeUserId: user.id, assigneeName: "User", assigneeEmail: user.email,
  title: "Research brief", category: "Assignment", priority: "high", status: "ongoing", progressStage: "content-refinement",
  dueDate: "2026-09-01", dueTime: "12:00", progress: 60, notes: null,
  createdAt: "2026-08-01T10:00:00Z", updatedAt: "2026-08-01T10:00:00Z",
}

function renderView(path = "/assignments/42") {
  disposeWorkspace()
  const router = createMemoryRouter([{ path: "/assignments/:id", element: <AssignmentView user={user} onSignOut={vi.fn()} /> }, { path: "/dashboard", element: <h1>Dashboard</h1> }], { initialEntries: [path] })
  return { router, ...render(<WorkspaceProvider user={user}><RouterProvider router={router} /></WorkspaceProvider>) }
}

describe("AssignmentView load states", () => {
  beforeEach(() => { vi.clearAllMocks(); getActivities.mockResolvedValue([]) })

  it.each(["0", "-1", "1.5", "invalid"])("redirects invalid id %s without requesting an entity", async (id) => {
    renderView(`/assignments/${id}`)
    expect(await screen.findByRole("heading", { name: "Dashboard" })).toBeVisible()
    expect(getById).not.toHaveBeenCalled()
  })

  it("shows loading then the privacy-safe not-found state only for a null result", async () => {
    let resolve!: (value: Assignment | null) => void
    getById.mockReturnValue(new Promise((done) => { resolve = done }))
    renderView()
    expect(document.querySelector('[aria-busy="true"]')).toBeTruthy()
    await waitFor(() => expect(getById).toHaveBeenCalled())
    resolve(null)
    expect(await screen.findByRole("heading", { name: "Assignment not found" })).toBeVisible()
  })

  it("shows a retryable error for a rejected assignment request and recovers", async () => {
    getById.mockRejectedValueOnce(new Error("private server detail")).mockResolvedValueOnce(assignment)
    const { user: interaction } = await import("@testing-library/user-event").then(({ default: setup }) => ({ user: setup.setup() }))
    renderView()
    expect(await screen.findByRole("heading", { name: "Could not load this assignment" })).toBeVisible()
    expect(screen.queryByText("private server detail")).not.toBeInTheDocument()
    await interaction.click(screen.getByRole("button", { name: "Try again" }))
    expect(await screen.findByRole("heading", { name: "Research brief" })).toBeVisible()
  })

  it("keeps the assignment usable when activity loading fails and retries activity", async () => {
    getById.mockResolvedValue(assignment)
    getActivities.mockRejectedValueOnce(new Error("activity failed")).mockResolvedValueOnce([])
    const { user: interaction } = await import("@testing-library/user-event").then(({ default: setup }) => ({ user: setup.setup() }))
    renderView()
    expect(await screen.findByRole("heading", { name: "Research brief" })).toBeVisible()
    expect(screen.getByRole("heading", { name: "Could not load activity" })).toBeVisible()
    await interaction.click(screen.getByRole("button", { name: "Try again" }))
    expect(await screen.findByText("User created the assignment")).toBeVisible()
  })

  it("keeps only the status above the assignment title and labels the facts card Details", async () => {
    getById.mockResolvedValue(assignment)
    renderView()

    const heading = await screen.findByRole("heading", { name: "Research brief" })
    const headingGroup = heading.parentElement

    expect(headingGroup).not.toBeNull()
    expect(within(headingGroup!).getByText("Ongoing")).toBeVisible()
    expect(headingGroup).not.toHaveTextContent("30% complete")
    expect(headingGroup).not.toHaveTextContent(/hrs left/i)
    expect(screen.getByRole("heading", { name: "Details" })).toBeVisible()
    expect(screen.queryByRole("heading", { name: "Workflow" })).not.toBeInTheDocument()
  })

  it("opens the delete confirmation from the assignment actions menu", async () => {
    getById.mockResolvedValue(assignment)
    const { default: userEvent } = await import("@testing-library/user-event")
    const interaction = userEvent.setup()
    renderView()

    const menu = await screen.findByRole("button", { name: "Assignment actions" })
    expect(screen.queryByRole("button", { name: "Delete" })).not.toBeInTheDocument()
    expect(within(menu.parentElement!).getByRole("link", { name: "Dashboard" })).toBeVisible()
    await interaction.click(menu)
    expect(screen.getByRole("menuitem", { name: "Edit" })).toBeVisible()
    await interaction.click(screen.getByRole("menuitem", { name: "Delete" }))

    const dialog = await screen.findByRole("alertdialog", { name: "Delete assignment?" })
    await interaction.click(within(dialog).getByRole("button", { name: "Cancel" }))
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument()
    expect(assignmentApi.remove).not.toHaveBeenCalled()
  })

  it("ignores stale responses after the route id changes", async () => {
    let resolveOld!: (value: Assignment | null) => void
    getById.mockReturnValueOnce(new Promise((done) => { resolveOld = done })).mockResolvedValueOnce({ ...assignment, id: 43, title: "Current assignment" })
    const { router } = renderView()
    await waitFor(() => expect(getById).toHaveBeenCalled())
    await router.navigate("/assignments/43")
    expect(await screen.findByRole("heading", { name: "Current assignment" })).toBeVisible()
    resolveOld({ ...assignment, title: "Stale assignment" })
    expect(screen.queryByRole("heading", { name: "Stale assignment" })).not.toBeInTheDocument()
  })

  it("masks, copies, reveals, and hides the private access code", async () => {
    getById.mockResolvedValue(assignment)
    const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined)
    const { user: interaction } = await import("@testing-library/user-event").then(({ default: setup }) => ({ user: setup.setup() }))
    renderView()
    await screen.findByRole("heading", { name: "Research brief" })
    expect(screen.queryByText("111111-222222-333333")).not.toBeInTheDocument()
    expect(document.body.innerHTML).not.toContain("111111-222222-333333")
    expect(window.location.href).not.toContain("111111")
    await interaction.click(screen.getByRole("button", { name: "Copy tracking details" }))
    expect(writeText).toHaveBeenCalledWith("Reference: AR-902AF8\nAccess code: 111111-222222-333333")
    await interaction.click(screen.getByRole("button", { name: "Reveal access code" }))
    expect(screen.getByText("111111-222222-333333")).toBeVisible()
    await interaction.click(screen.getByRole("button", { name: "Hide access code" }))
    expect(screen.queryByText("111111-222222-333333")).not.toBeInTheDocument()
  })

  it("disables both workflow selects while a status mutation is pending", async () => {
    let resolve!: (value: Assignment | null) => void
    getById.mockResolvedValue(assignment)
    vi.mocked(assignmentApi.updateStatus).mockReturnValue(new Promise((done) => { resolve = done }))
    const { user: interaction } = await import("@testing-library/user-event").then(({ default: setup }) => ({ user: setup.setup() }))
    renderView(); await screen.findByRole("heading", { name: "Research brief" })
    screen.getByRole("combobox", { name: "Status" }).focus(); await interaction.keyboard("{Enter}{End}{Enter}")
    expect(screen.getByRole("combobox", { name: "Status" })).toBeDisabled()
    expect(screen.getByRole("combobox", { name: /Progress/ })).toBeDisabled()
    expect(screen.getByText(/Stage 4 of 9/)).toBeVisible()
    expect(screen.getByRole("status")).toHaveTextContent(/saving assignment progress/i)
    resolve({ ...assignment, status: "completed", progress: 100 })
    await waitFor(() => expect(screen.getByRole("combobox", { name: "Status" })).toHaveTextContent("Completed"))
  })

  it("renders member facts without admin controls and handles quiet empty values", async () => {
    getById.mockResolvedValue({ ...assignment, currentUserRole: "member", dueDate: null, dueTime: null, notes: null })
    renderView(); await screen.findByRole("heading", { name: "Research brief" })
    expect(screen.getByText("No notes added.")).toBeVisible()
    expect(screen.getAllByText("No deadline").length).toBeGreaterThan(0)
    expect(screen.queryByRole("button", { name: "Assignment actions" })).not.toBeInTheDocument()
    expect(screen.queryByRole("combobox", { name: "Status" })).not.toBeInTheDocument()
    expect(screen.getByRole("combobox", { name: /Progress/ })).toBeVisible()
    expect(screen.queryByRole("heading", { name: "Client tracking" })).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Copy tracking details" })).not.toBeInTheDocument()
  })

  it.each([
    [{ status: "completed" as const, progress: 100 }, "Submitted"],
    [{ dueDate: "2020-01-01", dueTime: "00:00" }, "Overdue"],
  ])("renders workflow deadline state %s", async (changes, expected) => {
    getById.mockResolvedValue({ ...assignment, ...changes })
    renderView(); await screen.findByRole("heading", { name: "Research brief" })
    expect(screen.getAllByText(expected).length).toBeGreaterThan(0)
  })

  it("renders activity in chronological order and shortens the leading actor name", async () => {
    getById.mockResolvedValue(assignment)
    getActivities.mockResolvedValue([
      { id: 2, assignmentId: 42, userId: "u", actorName: "Avery Riley", action: "updated", message: "Avery Riley uploaded Avery Riley.pdf to assignment files", createdAt: "2026-08-03T10:00:00Z" },
      { id: 3, assignmentId: 42, userId: "u", actorName: "Avery Riley", action: "updated", message: "Avery Riley updated the progress of the assignment from brief-analysis (0%) to brief-analysis (15%) and started the assignment", createdAt: "2026-08-04T10:00:00Z" },
      { id: 1, assignmentId: 42, userId: "u", actorName: "Avery Riley", action: "created", message: "Created from client submission", createdAt: "2026-08-02T10:00:00Z" },
    ])
    renderView(); await screen.findByText("Created from client submission")
    const items = screen.getAllByRole("listitem")
    expect(items[0]).toHaveTextContent("Created from client submission")
    expect(items[1]).toHaveTextContent("Avery uploaded Avery Riley.pdf to assignment files")
    expect(items[2]).toHaveTextContent("Avery updated the progress of the assignment. Assignment is 15% complete.")
  })
})
