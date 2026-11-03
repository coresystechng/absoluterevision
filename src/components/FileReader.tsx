import { useEffect, useRef, useState } from "react"
import { ChevronLeft, ChevronRight, Loader2, ZoomIn, ZoomOut } from "lucide-react"
import { readAssignmentFile } from "@/api/assignment-files"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { StatePanel } from "@/components/StatePanel"
import { getReaderFormat, maxReaderBytes } from "../../shared/file-reader"
import type { AssignmentFile } from "@/types"

export default function FileReader({ file, userId, onClose }: { file: AssignmentFile; userId: string; onClose: () => void }) {
  const [data, setData] = useState<ArrayBuffer | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [zoom, setZoom] = useState(1)
  const format = getReaderFormat(file.name)
  useEffect(() => {
    const controller = new AbortController()
    setData(null)
    setError(null)
    if (file.sizeBytes > maxReaderBytes) { setError("The reader supports files up to 25 MB. Download this file to open it."); return }
    readAssignmentFile(userId, file.id, controller.signal).then((bytes) => {
      if (!controller.signal.aborted) {
        if (bytes.byteLength > maxReaderBytes) throw new Error("This file is too large to read in the app.")
        setData(bytes)
      }
    }).catch((reason: unknown) => {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : "Could not load this file.")
    })
    return () => controller.abort()
  }, [file.id, file.sizeBytes, userId, attempt])

  return <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
    <DialogContent className="flex h-[90dvh] max-h-[90dvh] w-[calc(100%-1rem)] max-w-6xl flex-col gap-3 overflow-hidden p-4 sm:p-6">
      <DialogHeader className="min-w-0 pr-8">
        <DialogTitle className="truncate">{file.name}</DialogTitle>
        <DialogDescription>{format === "pptx" ? "Slide content view. Original layouts, charts, animations, and media may not appear." : "Read this file without leaving your assignment."}</DialogDescription>
      </DialogHeader>
      <div className="flex items-center gap-2 border-b pb-3" role="toolbar" aria-label="Reader zoom">
        <Button variant="outline" size="sm" aria-label="Zoom out" disabled={zoom <= 0.5} onClick={() => setZoom((value) => Math.max(0.5, value - 0.25))}><ZoomOut className="h-4 w-4" /></Button>
        <span className="w-12 text-center text-sm" aria-live="polite">{Math.round(zoom * 100)}%</span>
        <Button variant="outline" size="sm" aria-label="Zoom in" disabled={zoom >= 2} onClick={() => setZoom((value) => Math.min(2, value + 0.25))}><ZoomIn className="h-4 w-4" /></Button>
      </div>
      <div className="min-h-0 flex-1 overflow-auto rounded-md border bg-muted/30">
        {error ? <StatePanel tone="error" title="Could not open preview" description={error} primaryAction={{ label: "Try again", onClick: () => setAttempt((value) => value + 1) }} live="assertive" /> : !data ? <Loading /> : format === "pdf" ? <PdfReader data={data} zoom={zoom} onError={setError} /> : format ? <OfficeReader data={data} format={format} zoom={zoom} onError={setError} /> : <StatePanel title="Preview unavailable" description="Download this file to open it." />}
      </div>
    </DialogContent>
  </Dialog>
}

function Loading() { return <div role="status" className="flex items-center justify-center gap-2 p-10 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading document...</div> }

function PdfReader({ data, zoom, onError }: { data: ArrayBuffer; zoom: number; onError: (message: string) => void }) {
  const [document, setDocument] = useState<import("pdfjs-dist").PDFDocumentProxy | null>(null)
  const [page, setPage] = useState(1)
  const [width, setWidth] = useState(760)
  const container = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const text = useRef<HTMLDivElement>(null)
  useEffect(() => {
    let disposed = false
    let task: import("pdfjs-dist").PDFDocumentLoadingTask | undefined
    void (async () => {
      const pdf = await import("pdfjs-dist")
      const worker = await import("pdfjs-dist/build/pdf.worker.min.mjs?url")
      await import("pdfjs-dist/web/pdf_viewer.css")
      if (disposed) return
      pdf.GlobalWorkerOptions.workerSrc = worker.default
      task = pdf.getDocument({ data: data.slice(0), cMapUrl: "/reader-assets/cmaps/", cMapPacked: true, standardFontDataUrl: "/reader-assets/standard_fonts/", wasmUrl: "/reader-assets/wasm/", iccUrl: "/reader-assets/iccs/" })
      const result = await task.promise
      if (!disposed) setDocument(result)
    })().catch(() => { if (!disposed) onError("This PDF could not be opened. It may be damaged or password-protected.") })
    return () => { disposed = true; void task?.destroy() }
  }, [data, onError])
  useEffect(() => {
    if (!container.current) return
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(240, entry.contentRect.width - 24)))
    observer.observe(container.current)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    if (!document || !canvas.current || !text.current) return
    let disposed = false
    let render: import("pdfjs-dist").RenderTask | undefined
    let layer: import("pdfjs-dist").TextLayer | undefined
    const canvasElement = canvas.current
    const textElement = text.current
    void (async () => {
      const { TextLayer } = await import("pdfjs-dist")
      const pdfPage = await document.getPage(page)
      if (disposed) return
      const viewport = pdfPage.getViewport({ scale: Math.min(width, 1000) / pdfPage.getViewport({ scale: 1 }).width * zoom })
      const ratio = Math.min(window.devicePixelRatio || 1, 2)
      canvasElement.width = Math.floor(viewport.width * ratio)
      canvasElement.height = Math.floor(viewport.height * ratio)
      canvasElement.style.width = `${viewport.width}px`
      canvasElement.style.height = `${viewport.height}px`
      textElement.replaceChildren()
      textElement.style.setProperty("--scale-factor", String(viewport.scale))
      textElement.style.setProperty("--total-scale-factor", String(viewport.scale))
      textElement.style.width = `${viewport.width}px`
      textElement.style.height = `${viewport.height}px`
      render = pdfPage.render({ canvas: canvasElement, viewport, transform: [ratio, 0, 0, ratio, 0, 0] })
      layer = new TextLayer({ textContentSource: pdfPage.streamTextContent(), container: textElement, viewport })
      await Promise.all([render.promise, layer.render()])
    })().catch(() => { if (!disposed) onError("This PDF page could not be displayed.") })
    return () => { disposed = true; render?.cancel(); layer?.cancel() }
  }, [document, page, width, zoom, onError])
  return <div ref={container} className="min-h-full">
    {!document ? <Loading /> : <>
      <div className="sticky top-0 z-10 flex items-center justify-center gap-3 border-b bg-popover p-2">
        <Button variant="outline" size="sm" aria-label="Previous page" disabled={page === 1} onClick={() => setPage((value) => value - 1)}><ChevronLeft className="h-4 w-4" /></Button>
        <span className="text-sm" aria-live="polite">Page {page} of {document.numPages}</span>
        <Button variant="outline" size="sm" aria-label="Next page" disabled={page === document.numPages} onClick={() => setPage((value) => value + 1)}><ChevronRight className="h-4 w-4" /></Button>
      </div>
      <div className="w-max min-w-full p-3"><div className="relative mx-auto w-fit bg-white text-black"><canvas ref={canvas} aria-label={`Page ${page}`} /><div ref={text} className="textLayer" /></div></div>
    </>}
  </div>
}

function OfficeReader({ data, format, zoom, onError }: { data: ArrayBuffer; format: "docx" | "pptx"; zoom: number; onError: (message: string) => void }) {
  const frame = useRef<HTMLIFrameElement>(null)
  const [loaded, setLoaded] = useState(false)
  const [ready, setReady] = useState(false)
  const [slides, setSlides] = useState<import("@/lib/office-reader").ReadingSlide[] | null>(null)
  useEffect(() => {
    let disposed = false
    if (format === "docx" && !ready) return
    void (async () => {
      const office = await import("@/lib/office-reader")
      if (format === "pptx") {
        const result = await office.readPresentation(data)
        if (!disposed) { setSlides(result); setLoaded(true) }
      } else {
        await office.loadOfficeArchive(data)
        const { renderAsync } = await import("docx-preview")
        const doc = frame.current?.contentDocument
        if (disposed || !doc) return
        const styles = doc.createElement("div")
        const content = doc.createElement("div")
        doc.body.replaceChildren(styles, content)
        await renderAsync(data, content, styles, { useBase64URL: true, renderAltChunks: false, renderComments: false, ignoreWidth: true, ignoreHeight: true, breakPages: true })
        for (const link of Array.from(content.querySelectorAll("a"))) {
          link.removeAttribute("href")
          link.removeAttribute("target")
          link.setAttribute("tabindex", "-1")
        }
        if (!disposed) setLoaded(true)
      }
    })().catch((error: unknown) => { if (!disposed) onError(error instanceof Error ? error.message : "This document could not be displayed.") })
    return () => { disposed = true }
  }, [data, format, onError, ready])
  useEffect(() => {
    if (loaded && frame.current?.contentDocument) frame.current.contentDocument.body.style.zoom = String(zoom)
  }, [zoom, loaded])
  if (format === "pptx") return <div className="p-3" style={{ zoom }}>
    {!slides ? <Loading /> : slides.map((slide, index) => <article key={index} aria-label={`Slide ${index + 1}`} className="mx-auto mb-4 max-w-3xl rounded-md border bg-background p-6 text-foreground shadow-sm">
      <h2 className="mb-4 text-sm font-semibold text-muted-foreground">Slide {index + 1} of {slides.length}</h2>
      {slide.blocks.length ? slide.blocks.map((block, position) => block.kind === "text" ? <p key={position} className="mb-3 whitespace-pre-wrap break-words leading-relaxed">{block.text}</p> : <img key={position} src={block.url} alt={block.alt} loading="lazy" className="my-4 max-h-[600px] max-w-full object-contain" />) : <p className="text-sm text-muted-foreground">This slide has no readable text or supported images. Download the original to see its full content.</p>}
    </article>)}
  </div>
  return <div className="relative h-full">
    {!loaded ? <div className="absolute inset-x-0 top-0"><Loading /></div> : null}
    <iframe ref={frame} title="Word document" sandbox="allow-same-origin" onLoad={() => setReady(true)} className={`h-full min-h-96 w-full border-0 bg-white ${loaded ? "" : "invisible"}`}
      srcDoc={'<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data: blob:; style-src \'unsafe-inline\'; font-src data: blob:; base-uri \'none\'; form-action \'none\'"><style>body{margin:0;color:#111;background:white;font-family:Arial,sans-serif}a{pointer-events:none}img,svg{max-width:100%}.docx-wrapper{padding:12px!important;background:#f1f1f1!important}.docx-wrapper>section.docx{width:auto!important;max-width:100%;padding:24px!important;box-sizing:border-box}</style></head><body></body></html>'} />
  </div>
}
