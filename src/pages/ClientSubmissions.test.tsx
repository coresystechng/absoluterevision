import { act, screen, within, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { ClientSubmissionsError, convertClientSubmission, getClientSubmissionDownloadUrl, getClientSubmissions, readClientSubmissionFile } from "@/api/client-submissions"
import { Route, Routes } from "react-router-dom"
import { acquireWorkspace, getWorkspaceGeneration, workspaceKeys } from "@/lib/workspace-cache"
import { toast } from "sonner"
import { ClientSubmissions } from "./ClientSubmissions"
import { renderWithRouter } from "@/test/render"
import type { ClientSubmissionsPage } from "../../shared/client-submissions"

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock("@/api/client-submissions", async (importOriginal) => ({ ...await importOriginal<typeof import("@/api/client-submissions")>(), getClientSubmissions: vi.fn(), getClientSubmissionDownloadUrl: vi.fn(), convertClientSubmission: vi.fn(), readClientSubmissionFile: vi.fn() }))
vi.mock("@/components/Navbar", () => ({ Navbar: () => <nav>Navigation</nav> }))
vi.mock("@/api/users", () => ({ getOrCreateUser: vi.fn(async (user) => ({ ...user, activeTeamId: 1, dashboardFilters: { types: [], priorities: [], statuses: [] }, createdAt: "2026-01-01" })) }))
const userProfile = { id: "admin", email: "admin@example.com", displayName: "Admin" }
const page: ClientSubmissionsPage = {
  submissions: [{ id: "b0d8c443-e1bc-49f1-8e68-f0f19c02a862", fullName: "Test Client", email: "client@example.com", submittedAt: "2026-10-12T10:00:00Z", convertedAt: null, assignmentId: null, teamId: null, files: [{ index: 0, name: "draft.pdf", mimeType: "application/pdf", sizeBytes: 100, status: "ready" }, { index: 1, name: "figure.png", mimeType: "image/png", sizeBytes: 200, status: "ready" }] }],
  teams: [{ id: 1, name: "Editorial", members: [{ userId: "admin", email: "admin@example.com", displayName: "Admin" }, { userId: "editor", email: "editor@example.com", displayName: "Editor" }] }],
  nextCursor: null,
}
const renderPage = () => renderWithRouter(<ClientSubmissions user={userProfile} onSignOut={() => undefined} />, { workspaceUser: userProfile })

beforeEach(() => {
  vi.mocked(getClientSubmissions).mockReset().mockResolvedValue(page)
  vi.mocked(convertClientSubmission).mockReset()
  vi.mocked(getClientSubmissionDownloadUrl).mockReset()
  vi.mocked(readClientSubmissionFile).mockReset()
  vi.spyOn(window, "open").mockReturnValue(null)
})

describe("client submissions inbox", () => {
  it("renders grouped files, contact details, and a usable download link when popups are blocked", async () => {
    vi.mocked(getClientSubmissionDownloadUrl).mockResolvedValue({ url: "https://example.com/download" })
    const { user } = renderPage()
    expect(await screen.findByRole("heading", { name: "Test Client" })).toBeVisible()
    const newLabel = screen.getByText("New submission", { exact: true })
    expect(newLabel).toHaveClass("sr-only")
    expect(newLabel.parentElement?.querySelector(".bg-destructive")).toHaveAttribute("aria-hidden", "true")
    expect(screen.queryByText("New", { exact: true })).not.toBeInTheDocument()
    expect(screen.getByRole("link", { name: "client@example.com" })).toHaveAttribute("href", "mailto:client@example.com")
    expect(within(screen.getByRole("list", { name: "Files from Test Client" })).getAllByRole("listitem")).toHaveLength(2)
    await user.click(screen.getByRole("button", { name: "Download figure.png" }))
    expect(await screen.findByRole("link", { name: "Open file" })).toHaveAttribute("href", "https://example.com/download")
    expect(getClientSubmissionDownloadUrl).toHaveBeenCalledWith(page.submissions[0].id, 1)
  })

  it("denies members access and offers a dashboard return", async () => {
    vi.mocked(getClientSubmissions).mockRejectedValue(new ClientSubmissionsError("Only admins can access submissions.", 403))
    renderPage()
    expect(await screen.findByRole("heading", { name: "Admin access required" })).toBeVisible()
    expect(screen.getByRole("button", { name: "Back to dashboard" })).toBeVisible()
    expect(screen.queryByRole("button", { name: "Create assignment" })).not.toBeInTheDocument()
  })

  it("reads a ready text submission as plain text before creating an assignment", async () => {
    const submission = page.submissions[0]
    vi.mocked(getClientSubmissions).mockResolvedValue({ ...page, submissions: [{
      ...submission,
      files: [{ ...submission.files[0], name: "brief.txt", mimeType: "text/plain" }, submission.files[1]],
    }] })
    const contents = "Project brief — draft & sources\n<b>Example markup</b>"
    vi.mocked(readClientSubmissionFile).mockResolvedValue(new TextEncoder().encode(contents).buffer)
    const { user } = renderPage()
    await user.click(await screen.findByRole("button", { name: "View brief.txt" }))
    const reader = await screen.findByRole("dialog", { name: "brief.txt" })
    expect(await within(reader).findByText(/Project brief/)).toHaveTextContent("<b>Example markup</b>")
    expect(reader.querySelector("b")).toBeNull()
    expect(readClientSubmissionFile).toHaveBeenCalledWith(submission.id, 0, expect.any(AbortSignal))
    expect(convertClientSubmission).not.toHaveBeenCalled()
    await user.click(within(reader).getByRole("button", { name: "Close" }))
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Create assignment" })).toBeEnabled()
    expect(screen.queryByRole("button", { name: "View figure.png" })).not.toBeInTheDocument()
  })

  it("creates an assignment with the chosen assignee and keeps the dialog open on failure", async () => {
    vi.mocked(convertClientSubmission).mockRejectedValueOnce(new Error("Uploads are still pending"))
    const { user } = renderPage()
    await user.click(await screen.findByRole("button", { name: "Create assignment" }))
    const dialog = screen.getByRole("dialog")
    expect(within(dialog).getByLabelText("Assignment title")).toHaveValue("draft")
    await user.selectOptions(within(dialog).getByLabelText("Assignee"), "editor")
    await user.selectOptions(within(dialog).getByLabelText("Assignment type"), "Design")
    await user.click(within(dialog).getByRole("button", { name: "Create assignment" }))
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Uploads are still pending")
    expect(convertClientSubmission).toHaveBeenCalledWith(expect.objectContaining({ submissionId: page.submissions[0].id, teamId: 1, assigneeUserId: "editor", category: "Design", title: "draft" }))
  })

  it("prevents conversion during incomplete uploads and offers the existing assignment after conversion", async () => {
    vi.mocked(getClientSubmissions).mockResolvedValue({ ...page, submissions: [{ ...page.submissions[0], files: [{ ...page.submissions[0].files[0], status: "pending" }] }] })
    const { user } = renderPage()
    expect(await screen.findByRole("button", { name: "Create assignment" })).toBeDisabled()
    expect(screen.getByText("Uploading", { exact: true })).toBeVisible()
    expect(screen.queryByText("New submission", { exact: true })).not.toBeInTheDocument()
    vi.mocked(getClientSubmissions).mockResolvedValue({ ...page, submissions: [{ ...page.submissions[0], convertedAt: "2026-10-12T11:00:00Z", assignmentId: 42 }] })
    await user.click(screen.getByRole("button", { name: "Refresh" }))
    expect(await screen.findByRole("link", { name: "Open assignment" })).toHaveAttribute("href", "/assignments/42")
    expect(screen.getByText("Assignment created", { exact: true })).toBeVisible()
    expect(screen.queryByText("New submission", { exact: true })).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Create assignment" })).not.toBeInTheDocument()
  })

  it("searches on submit and loads the next page", async () => {
    const { user } = renderPage()
    await screen.findByText("draft.pdf")
    await user.type(screen.getByRole("textbox", { name: "Search client submissions" }), "Client")
    vi.mocked(getClientSubmissions).mockResolvedValue({ ...page, nextCursor: "next-page" })
    await user.click(screen.getByRole("button", { name: "Search" }))
    await user.click(await screen.findByRole("button", { name: "Load more submissions" }))
    expect(getClientSubmissions).toHaveBeenLastCalledWith({ search: "Client", status: "new", cursor: "next-page" })
  })
})

it("invalidates the destination list and navigates without waiting for list revalidation", async () => {
  vi.mocked(convertClientSubmission).mockResolvedValue({ assignmentId: 42 })
  const { user } = renderWithRouter(<Routes><Route path="/" element={<ClientSubmissions user={userProfile} onSignOut={() => undefined} />} /><Route path="/assignments/:id" element={<h1>Destination assignment</h1>} /></Routes>, { workspaceUser: userProfile })
  await user.click(await screen.findByRole("button", { name: "Create assignment" }))
  const client = getWorkspaceGeneration()!.client
  client.setQueryData(workspaceKeys.assignments("admin", 1), [])
  client.setQueryData(workspaceKeys.assignments("admin", 2), [])
  await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Create assignment" }))
  expect(await screen.findByRole("heading", { name: "Destination assignment" })).toBeVisible()
  expect(client.getQueryState(workspaceKeys.assignments("admin", 1))?.isInvalidated).toBe(true)
  expect(client.getQueryState(workspaceKeys.assignments("admin", 2))?.isInvalidated).toBe(false)
})
it("ignores a deferred conversion completion after account transition", async () => {
  vi.mocked(toast.success).mockClear()
  let resolve!: (value: { assignmentId: number }) => void
  vi.mocked(convertClientSubmission).mockReturnValueOnce(new Promise((done) => { resolve = done }))
  const { user } = renderWithRouter(<Routes><Route path="/" element={<ClientSubmissions user={userProfile} onSignOut={() => undefined} />} /><Route path="/assignments/:id" element={<h1>Destination assignment</h1>} /></Routes>, { workspaceUser: userProfile })
  await user.click(await screen.findByRole("button", { name: "Create assignment" }))
  await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Create assignment" }))
  await waitFor(() => expect(convertClientSubmission).toHaveBeenCalled())
  act(() => { acquireWorkspace("new-account") })
  await act(async () => resolve({ assignmentId: 42 }))
  expect(screen.queryByRole("heading", { name: "Destination assignment" })).not.toBeInTheDocument()
  expect(toast.success).not.toHaveBeenCalled()
  expect(getWorkspaceGeneration()?.userId).toBe("new-account")
})
