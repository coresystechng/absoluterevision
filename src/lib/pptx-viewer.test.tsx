import { beforeEach, describe, expect, it, vi } from "vitest"
import { openPresentationView } from "./pptx-viewer"
import { loadOfficeArchive } from "./office-reader"

const mocks = vi.hoisted(() => ({ constructor: vi.fn(), load: vi.fn(), renderList: vi.fn(), setZoom: vi.fn(), destroy: vi.fn(), parse: vi.fn(), build: vi.fn() }))
vi.mock("./office-reader", () => ({ loadOfficeArchive: vi.fn() }))
vi.mock("@aiden0z/pptx-renderer/browser", () => ({
  PptxViewer: class { constructor(...args: unknown[]) { mocks.constructor(...args) } load = mocks.load; renderList = mocks.renderList; setZoom = mocks.setZoom; destroy = mocks.destroy },
  parseZipLazyMedia: mocks.parse, buildPresentation: mocks.build,
}))
beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(loadOfficeArchive).mockResolvedValue({} as never)
  mocks.parse.mockResolvedValue({})
  mocks.build.mockReturnValue({ slides: [{}] })
  mocks.renderList.mockResolvedValue(undefined)
})
const open = (signal = new AbortController().signal) => openPresentationView(new ArrayBuffer(1), document.createElement("div"), document.createElement("div"), 100, signal, vi.fn())
describe("visual PPTX adapter", () => {
  it("enforces resource limits, blocks remote media and uses a windowed list", async () => {
    const viewer = await open()
    expect(mocks.parse).toHaveBeenCalledWith(expect.any(ArrayBuffer), expect.objectContaining({ maxEntries: 2000, maxTotalUncompressedBytes: 100 * 1024 * 1024 }))
    expect(mocks.constructor).toHaveBeenCalledWith(expect.any(HTMLElement), expect.objectContaining({ externalMedia: "block", pdfjs: false, zoomPercent: 100 }))
    expect(mocks.renderList).toHaveBeenCalledWith(expect.objectContaining({ windowed: true, showSlideLabels: true }))
    await viewer.setZoom(125)
    expect(mocks.setZoom).toHaveBeenCalledWith(125)
    viewer.destroy()
  })
  it("rejects unsafe archives before invoking the renderer", async () => {
    vi.mocked(loadOfficeArchive).mockRejectedValueOnce(new Error("Unsafe archive"))
    await expect(open()).rejects.toThrow("Unsafe archive")
    expect(mocks.parse).not.toHaveBeenCalled()
  })
  it("rejects excessive slide counts before rendering", async () => {
    mocks.build.mockReturnValue({ slides: Array.from({ length: 301 }, () => ({})) })
    await expect(open()).rejects.toThrow("1–300 slides")
    expect(mocks.constructor).not.toHaveBeenCalled()
  })
  it("destroys resources once when aborted and prevents later zoom work", async () => {
    const controller = new AbortController()
    const viewer = await open(controller.signal)
    controller.abort()
    viewer.destroy()
    await viewer.setZoom(125)
    expect(mocks.destroy).toHaveBeenCalledTimes(1)
    expect(mocks.setZoom).not.toHaveBeenCalled()
  })
  it("releases resources if initial rendering fails", async () => {
    mocks.renderList.mockRejectedValueOnce(new Error("Render failed"))
    await expect(open()).rejects.toThrow("Render failed")
    expect(mocks.destroy).toHaveBeenCalledTimes(1)
  })
})
