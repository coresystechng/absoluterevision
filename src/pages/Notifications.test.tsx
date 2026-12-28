import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter, useLocation } from "react-router-dom"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { Notifications } from "@/pages/Notifications"

const mocks = vi.hoisted(() => ({
  getInboxPage: vi.fn(),
  getUnreadCount: vi.fn(),
  markRead: vi.fn(),
  markAllRead: vi.fn(),
  dismiss: vi.fn(),
  toastError: vi.fn(),
  toastInfo: vi.fn(),
}))

vi.mock("@/api/notifications", () => ({
  createNotificationsClient: () => ({
    getInboxPage: mocks.getInboxPage,
    getUnreadCount: mocks.getUnreadCount,
    markRead: mocks.markRead,
    markAllRead: mocks.markAllRead,
    dismiss: mocks.dismiss,
  }),
  notificationsChangedEvent: "absolute-revision:notifications-changed",
}))
vi.mock("@/components/Navbar", () => ({ Navbar: () => <div data-testid="navbar" /> }))
vi.mock("sonner", () => ({ toast: { error: mocks.toastError, info: mocks.toastInfo } }))

const owner = { id: "owner", email: "owner@example.com", displayName: "Owner" }
const member = { id: "member", email: "member@example.com", displayName: "Member" }
const item = { id: "n1", eventKey: "submission-1", type: "submission.ready", title: "New client submission", body: "Review the uploaded files.", createdAt: "2026-11-27T10:00:00.000Z", readAt: null }

function LocationProbe() {
  return <output data-testid="path">{useLocation().pathname}</output>
}

function renderPage(user = owner) {
  return render(<MemoryRouter initialEntries={["/notifications"]}><Notifications user={user} onSignOut={() => undefined} /><LocationProbe /></MemoryRouter>)
}

describe("Notifications", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.getInboxPage.mockResolvedValue({ items: [item], nextCursor: null })
    mocks.getUnreadCount.mockResolvedValue(1)
    mocks.markRead.mockResolvedValue(true)
    mocks.markAllRead.mockResolvedValue(1)
    mocks.dismiss.mockResolvedValue(true)
  })

  it("opens a team member's handoff from the notifications page", async () => {
    const user = userEvent.setup()
    mocks.getInboxPage.mockResolvedValue({ items: [{
      ...item,
      eventKey: "assignment.handoff:41:created",
      type: "assignment.handoff",
      title: "Research brief",
      body: "You have been assigned a new task.",
    }], nextCursor: null })
    renderPage(member)
    expect(await screen.findByRole("heading", { name: "Notifications" })).toBeVisible()
    await user.click(await screen.findByRole("link", { name: "View assignment" }))
    expect(mocks.markRead).toHaveBeenCalledWith(item.id)
    await waitFor(() => expect(screen.getByTestId("path")).toHaveTextContent("/assignments/41"))
  })

  it("loads an accessible alert, marks it read before navigating, and keeps client submissions separate", async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByRole("button", { name: "New client submission" })
    await user.click(screen.getByRole("button", { name: "New client submission" }))
    await waitFor(() => expect(mocks.markRead).toHaveBeenCalledWith("n1"))
    expect(screen.getByTestId("path")).toHaveTextContent("/client-submissions")
  })

  it("switches the unread red dot to a read green dot with screen reader labels", async () => {
    const user = userEvent.setup()
    renderPage()
    const unreadLabel = await screen.findByText("Unread", { exact: true })
    const dot = unreadLabel.parentElement?.querySelector(".bg-destructive")
    expect(unreadLabel).toHaveClass("sr-only")
    expect(dot).toHaveAttribute("aria-hidden", "true")
    expect(screen.queryByText("New", { exact: true })).not.toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "Mark New client submission as read" }))
    const readLabel = await screen.findByText("Read", { exact: true })
    expect(readLabel).toHaveClass("sr-only")
    expect(readLabel.parentElement?.querySelector(".bg-success-foreground")).toHaveAttribute("aria-hidden", "true")
    expect(readLabel.parentElement?.querySelector(".bg-destructive")).toBeNull()
    expect(screen.queryByText("Unread", { exact: true })).not.toBeInTheDocument()
  })

  it.each([
    ["created", "New assignment", "41", "An assignment was added to your team."],
    ["status-changed", "Assignment status changed", "42", "The status changed to Completed."],
    ["progress-changed", "Assignment progress changed", "43", "The progress changed to Review."],
    ["details-changed", "Assignment details changed", "44", "The due date changed."],
    ["file-uploaded", "Assignment file uploaded", "45", "A file was added to the assignment."],
    ["reassigned", "Assignment reassigned", "46", "Updated: Assignee"],
    ["comment", "New assignment comment", "47", "A teammate commented on an assignment."],
    ["overdue", "Assignment overdue", "48", "This assignment has passed its deadline."],
  ])("opens the affected assignment after marking the %s notification read", async (change, title, assignmentId, body) => {
    const user = userEvent.setup()
    let resolveRead!: (changed: boolean) => void
    mocks.markRead.mockImplementationOnce(() => new Promise<boolean>((resolve) => { resolveRead = resolve }))
    mocks.getInboxPage.mockResolvedValue({ items: [{
      ...item,
      id: "n2",
      eventKey: `assignment.${change}:${assignmentId}:${change === "created" ? "created" : "17"}`,
      type: `assignment.${change}`,
      title,
      body,
    }], nextCursor: null })
    renderPage()
    expect(await screen.findByRole("heading", { name: title })).toBeVisible()
    expect(screen.getByText(body)).toBeVisible()
    const link = screen.getByRole("link", { name: "View assignment" })
    const destination = `/assignments/${assignmentId}`
    expect(link).toHaveAttribute("href", destination)
    await user.click(link)
    expect(mocks.markRead).toHaveBeenCalledWith("n2")
    expect(screen.getByTestId("path").textContent).toBe("/notifications")
    resolveRead(true)
    await waitFor(() => expect(screen.getByTestId("path").textContent).toBe(destination))
  })

  it("leaves a status notification with an invalid assignment ID readable and dismissible", async () => {
    mocks.getInboxPage.mockResolvedValue({ items: [{
      ...item,
      eventKey: "assignment.status-changed:invalid:17",
      type: "assignment.status-changed",
      title: "Assignment status changed",
    }], nextCursor: null })
    renderPage()
    expect(await screen.findByRole("heading", { name: "Assignment status changed" })).toBeVisible()
    expect(screen.queryByRole("link", { name: "View assignment" })).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Mark Assignment status changed as read" })).toBeEnabled()
    expect(screen.getByRole("button", { name: "Dismiss Assignment status changed" })).toBeEnabled()
  })

  it("recovers from a load error", async () => {
    mocks.getInboxPage.mockRejectedValueOnce(new Error("Temporary outage")).mockResolvedValueOnce({ items: [item], nextCursor: null })
    const user = userEvent.setup()
    renderPage()
    expect(await screen.findByRole("heading", { name: "Could not load notifications" })).toBeVisible()
    await user.click(screen.getByRole("button", { name: "Try again" }))
    expect(await screen.findByRole("button", { name: "New client submission" })).toBeVisible()
  })

  it("keeps paging available after the final visible item is dismissed", async () => {
    const user = userEvent.setup()
    mocks.getInboxPage.mockResolvedValue({ items: [item], nextCursor: "cursor-2" })
    renderPage()
    await screen.findByRole("button", { name: "Dismiss New client submission" })
    await user.click(screen.getByRole("button", { name: "Dismiss New client submission" }))
    expect(await screen.findByRole("button", { name: "Load more notifications" })).toBeVisible()
  })

  it("keeps mark-all available when unread items may be on a later page", async () => {
    mocks.getInboxPage.mockResolvedValue({ items: [{ ...item, readAt: "2026-11-27T10:01:00.000Z" }], nextCursor: "cursor-2" })
    renderPage()
    const markAll = await screen.findByRole("button", { name: "Mark all read" })
    expect(markAll).toBeEnabled()
  })

  it("handles a stale action result by refreshing instead of mutating the row", async () => {
    const user = userEvent.setup()
    mocks.markRead.mockResolvedValueOnce(false).mockResolvedValueOnce(true)
    renderPage()
    await screen.findByRole("button", { name: "Mark New client submission as read" })
    await user.click(screen.getByRole("button", { name: "Mark New client submission as read" }))
    await waitFor(() => expect(mocks.getInboxPage).toHaveBeenCalledTimes(2))
    expect(mocks.toastInfo).toHaveBeenCalled()
    await user.click(screen.getByRole("button", { name: "Mark New client submission as read" }))
    await waitFor(() => expect(mocks.markRead).toHaveBeenCalledTimes(2))
  })

  it("does not navigate when marking an alert read fails", async () => {
    const user = userEvent.setup()
    mocks.markRead.mockRejectedValueOnce(new Error("Session expired"))
    renderPage()
    await screen.findByRole("button", { name: "New client submission" })
    await user.click(screen.getByRole("button", { name: "New client submission" }))
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith("Session expired"))
    expect(screen.getByTestId("path")).toHaveTextContent("/notifications")
  })
})
