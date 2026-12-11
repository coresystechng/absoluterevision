import { act, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vitest"
import FileReader from "./FileReader"

vi.mock("@/components/PresentationReader", () => ({ default: () => <p>Presentation content</p> }))
const file = { name: "Slides.pptx", sizeBytes: 10 }
describe("FileReader", () => {
  it("shows readable content, supports zoom and closes", async () => {
    const loadFile = vi.fn().mockResolvedValue(new ArrayBuffer(10))
    const user = userEvent.setup()
    const onClose = vi.fn()
    render(<FileReader file={file} loadFile={loadFile} onClose={onClose} />)
    expect(await screen.findByText("Presentation content")).toBeVisible()
    await user.click(screen.getByRole("button", { name: "Zoom in" }))
    expect(screen.getByText("125%")).toBeVisible()
    await user.click(screen.getByRole("button", { name: "Close" }))
    expect(onClose).toHaveBeenCalled()
  })
  it("shows failures and retries loading", async () => {
    const loadFile = vi.fn().mockRejectedValueOnce(new Error("Access denied")).mockResolvedValueOnce(new ArrayBuffer(10))
    const user = userEvent.setup()
    render(<FileReader file={file} loadFile={loadFile} onClose={vi.fn()} />)
    expect(await screen.findByRole("alert")).toHaveTextContent("Access denied")
    await user.click(screen.getByRole("button", { name: "Try again" }))
    expect(await screen.findByText("Presentation content")).toBeVisible()
  })
  it("aborts the file request when closed", async () => {
    const loadFile = vi.fn<(signal: AbortSignal) => Promise<ArrayBuffer>>().mockReturnValue(new Promise(() => {}))
    const { unmount } = render(<FileReader file={file} loadFile={loadFile} onClose={vi.fn()} />)
    await waitFor(() => expect(loadFile).toHaveBeenCalled())
    const signal = loadFile.mock.calls[0][0]
    await act(async () => unmount())
    expect(signal.aborted).toBe(true)
  })
})
