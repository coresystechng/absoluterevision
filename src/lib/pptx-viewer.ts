import { loadOfficeArchive } from "@/lib/office-reader"
import { maxReaderBytes } from "../../shared/file-reader"

export type PresentationView = {
  setZoom: (percent: number) => Promise<void>
  destroy: () => void
}

export async function openPresentationView(
  data: ArrayBuffer,
  container: HTMLElement,
  scrollContainer: HTMLElement,
  zoomPercent: number,
  signal: AbortSignal,
  onContentError: () => void,
): Promise<PresentationView> {
  // Keep the same actual-expanded-byte and external-resource checks as Word
  // and the text fallback before passing user uploads to the visual renderer.
  await loadOfficeArchive(data)
  signal.throwIfAborted()
  const { PptxViewer, parseZipLazyMedia, buildPresentation } = await import("@aiden0z/pptx-renderer/browser")
  signal.throwIfAborted()
  const limits = {
    maxEntries: 2000,
    maxEntryUncompressedBytes: maxReaderBytes,
    maxTotalUncompressedBytes: 100 * 1024 * 1024,
    maxMediaBytes: 100 * 1024 * 1024,
    maxConcurrency: 2,
  }
  const files = await parseZipLazyMedia(data, limits)
  signal.throwIfAborted()
  const presentation = buildPresentation(files, { lazySlides: true })
  if (!presentation.slides.length || presentation.slides.length > 300) throw new Error("The reader supports presentations with 1–300 slides.")
  const viewer = new PptxViewer(container, {
    fitMode: "contain", zoomPercent, scrollContainer, zipLimits: limits,
    externalMedia: "block", lazySlides: true, lazyMedia: true,
    // Avoid the renderer trying to auto-resolve optional remote PDF assets.
    // EMF-only artwork remains best-effort; the original can still be downloaded.
    pdfjs: false,
    onSlideError: onContentError,
    onNodeError: onContentError,
  })
  let destroyed = false
  const destroy = () => {
    if (destroyed) return
    destroyed = true
    signal.removeEventListener("abort", destroy)
    viewer.destroy()
  }
  signal.addEventListener("abort", destroy, { once: true })
  try {
    signal.throwIfAborted()
    viewer.load(presentation)
    await viewer.renderList({ windowed: true, initialSlides: 2, batchSize: 2, showSlideLabels: true })
    signal.throwIfAborted()
    return { setZoom: async (percent) => { if (!destroyed) await viewer.setZoom(percent) }, destroy }
  } catch (error) {
    destroy()
    throw error
  }
}
