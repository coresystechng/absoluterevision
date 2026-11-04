import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"
import PresentationReader from "./PresentationReader"
import { openPresentationView } from "@/lib/pptx-viewer"

vi.mock("@/lib/pptx-viewer", () => ({ openPresentationView: vi.fn() }))
vi.mock("@/lib/office-reader", () => ({ readPresentation: vi.fn().mockResolvedValue([{ blocks: [{ kind: "text", text: "Fallback slide text" }] }]) }))
const instance = { setZoom: vi.fn().mockResolvedValue(undefined), destroy: vi.fn() }
const data = new ArrayBuffer(8)
function mount(zoom = 1) {
  const scrollContainer = { current: document.createElement("div") }
  const onError = vi.fn()
  return { ...render(<PresentationReader data={data} zoom={zoom} scrollContainer={scrollContainer} onError={onError} />), scrollContainer, onError }
}
beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(openPresentationView).mockImplementation(async (_data, host) => { host.textContent = "Visual slide"; return instance })
})
describe("PresentationReader", () => {
  it("opens visual slides by default and applies toolbar zoom without reopening the file", async () => {
    const { rerender, scrollContainer, onError } = mount()
    expect(await screen.findByText("Visual slide")).toBeVisible()
    await waitFor(() => expect(screen.getByRole("region", { name: "Presentation slides" })).toHaveAttribute("aria-busy", "false"))
    rerender(<PresentationReader data={data} zoom={1.5} scrollContainer={scrollContainer} onError={onError} />)
    await waitFor(() => expect(instance.setZoom).toHaveBeenCalledWith(150))
    expect(openPresentationView).toHaveBeenCalledTimes(1)
  })
  it("releases visual resources when switching to text view", async () => {
    const user = userEvent.setup()
    mount()
    await screen.findByText("Visual slide")
    await user.click(screen.getByRole("button", { name: "Text view" }))
    expect(await screen.findByText("Fallback slide text")).toBeVisible()
    expect(instance.destroy).toHaveBeenCalled()
  })
  it("falls back to readable content when the visual renderer fails", async () => {
    vi.mocked(openPresentationView).mockRejectedValue(new Error("Renderer unavailable"))
    mount()
    expect(await screen.findByText("Fallback slide text")).toBeVisible()
    expect(screen.getByRole("status")).toHaveTextContent("slide preview could not be displayed")
  })
  it("aborts pending work on close", async () => {
    vi.mocked(openPresentationView).mockReturnValue(new Promise(() => {}))
    const { unmount } = mount()
    await waitFor(() => expect(openPresentationView).toHaveBeenCalled())
    const signal = vi.mocked(openPresentationView).mock.calls[0][4]
    unmount()
    expect(signal.aborted).toBe(true)
  })
})
