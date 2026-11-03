import { act, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vitest"
import FileReader from "./FileReader"
import { readAssignmentFile } from "@/api/assignment-files"
import type { AssignmentFile } from "@/types"

vi.mock("@/api/assignment-files", () => ({ readAssignmentFile: vi.fn() }))
vi.mock("@/lib/office-reader", () => ({ readPresentation: vi.fn().mockResolvedValue([{ blocks: [{ kind: "text", text: "Presentation content" }] }]) }))
const file = { id: 1, name: "Slides.pptx", sizeBytes: 10 } as AssignmentFile
describe("FileReader", () => {
  it("shows readable content, supports zoom and closes", async () => {
    vi.mocked(readAssignmentFile).mockResolvedValue(new ArrayBuffer(10))
    const user = userEvent.setup()
    const onClose = vi.fn()
    render(<FileReader file={file} userId="u" onClose={onClose} />)
    expect(await screen.findByText("Presentation content")).toBeVisible()
    await user.click(screen.getByRole("button", { name: "Zoom in" }))
    expect(screen.getByText("125%")).toBeVisible()
    await user.click(screen.getByRole("button", { name: "Close" }))
    expect(onClose).toHaveBeenCalled()
  })
  it("shows failures and retries loading", async () => {
    vi.mocked(readAssignmentFile).mockRejectedValueOnce(new Error("Access denied")).mockResolvedValueOnce(new ArrayBuffer(10))
    const user = userEvent.setup()
    render(<FileReader file={file} userId="u" onClose={vi.fn()} />)
    expect(await screen.findByRole("alert")).toHaveTextContent("Access denied")
    await user.click(screen.getByRole("button", { name: "Try again" }))
    expect(await screen.findByText("Presentation content")).toBeVisible()
  })
  it("aborts the file request when closed", async () => {
    vi.mocked(readAssignmentFile).mockReturnValue(new Promise(() => {}))
    const { unmount } = render(<FileReader file={file} userId="u" onClose={vi.fn()} />)
    await waitFor(() => expect(readAssignmentFile).toHaveBeenCalled())
    const signal = vi.mocked(readAssignmentFile).mock.calls.at(-1)![2]
    await act(async () => unmount())
    expect(signal.aborted).toBe(true)
  })
})
