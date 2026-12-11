import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vitest"
import { getAssignmentFiles, getDropboxStatus } from "@/api/assignment-files"
import { AssignmentFiles } from "./AssignmentFiles"
import type { AssignmentFile } from "@/types"

vi.hoisted(() => { vi.stubEnv("VITE_DROPBOX_OWNER_USER_ID", "owner") })
vi.mock("@/api/assignment-files", () => ({
  getAssignmentFiles: vi.fn().mockResolvedValue(["Brief.pdf", "Notes.docx", "Slides.pptx", "Archive.zip"].map((name, index) => ({ id: index + 1, name, mimeType: "application/octet-stream", sizeBytes: 100, category: "brief", status: "ready", createdAt: "2026-01-01T00:00:00Z" } satisfies Partial<AssignmentFile>))),
  getDropboxStatus: vi.fn().mockResolvedValue({ isConfigured: true, isConnected: true }),
  getAssignmentFileDownloadUrl: vi.fn(), getDropboxAuthUrl: vi.fn(), removeAssignmentFile: vi.fn(), uploadAssignmentFile: vi.fn(),
}))
vi.mock("@/components/FileReader", () => ({ default: ({ file }: { file: AssignmentFile }) => <div role="dialog">Reading {file.name}</div> }))
const props = { assignmentId: 1, user: { id: "reader", email: "reader@example.com", displayName: "Reader" }, actorName: "Reader", onActivityChange: vi.fn(), canUpload: false, canDelete: false }
describe("AssignmentFiles reading", () => {
  it("shows the Dropbox status on an accessible icon during loading and after connection", async () => {
    render(<AssignmentFiles {...props} />)
    expect(screen.getByRole("img", { name: "Checking Dropbox connection" })).toHaveClass("text-warning-foreground")
    expect(await screen.findByRole("img", { name: "Dropbox connected" })).toHaveClass("text-success-foreground")
  })
  it("indicates an unsuccessful Dropbox connection on the status icon", async () => {
    vi.mocked(getDropboxStatus).mockRejectedValueOnce(new Error("Dropbox unavailable"))
    render(<AssignmentFiles {...props} />)
    expect(await screen.findByRole("img", { name: "Could not check Dropbox connection" })).toHaveClass("text-danger-foreground")
    expect(screen.getByRole("button", { name: "Try again" })).toBeVisible()
  })
  it("keeps the connected indicator when only the assignment file list fails", async () => {
    vi.mocked(getAssignmentFiles).mockRejectedValueOnce(new Error("File list unavailable"))
    render(<AssignmentFiles {...props} />)
    expect(await screen.findByText("Could not load assignment files")).toBeVisible()
    expect(screen.getByRole("img", { name: "Dropbox connected" })).toHaveClass("text-success-foreground")
  })
  it("offers View for supported formats and opens the selected file", async () => {
    const user = userEvent.setup()
    render(<AssignmentFiles {...props} />)
    const buttons = await screen.findAllByRole("button", { name: "View" })
    expect(buttons).toHaveLength(3)
    await user.click(buttons[0])
    expect(await screen.findByRole("dialog")).toHaveTextContent("Reading Brief.pdf")
  })
  it("does not expose reading controls without file access", async () => {
    render(<AssignmentFiles {...props} canDownload={false} />)
    await screen.findByText("Brief.pdf")
    expect(screen.queryByRole("button", { name: "View" })).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Download" })).not.toBeInTheDocument()
  })
})
