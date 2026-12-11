import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react"
import { Loader2, ZoomIn, ZoomOut } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { StatePanel } from "@/components/StatePanel"
import { cn } from "@/lib/utils"
import { getReaderFormat, maxReaderBytes } from "../../shared/file-reader"

const PresentationReader = lazy(() => import("@/components/PresentationReader"))

export default function FileReader({ file, loadFile, onClose }: {
  file: { name: string; sizeBytes: number }
  loadFile: (signal: AbortSignal) => Promise<ArrayBuffer>
  onClose: () => void
}) {
  const [data, setData] = useState<ArrayBuffer | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [zoom, setZoom] = useState(1)
  const format = getReaderFormat(file.name)
  const scrollContainer = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const controller = new AbortController()
    setData(null)
    setError(null)
    if (file.sizeBytes > maxReaderBytes) { setError("The reader supports files up to 25 MB. Download this file to open it."); return }
    loadFile(controller.signal).then((bytes) => {
      if (!controller.signal.aborted) {
        if (bytes.byteLength > maxReaderBytes) throw new Error("This file is too large to read in the app.")
        setData(bytes)
      }
    }).catch((reason: unknown) => {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : "Could not load this file.")
    })
    return () => controller.abort()
  }, [file.sizeBytes, loadFile, attempt])

  let content = <Loading />
  if (error) {
    content = <StatePanel tone="error" title="Could not open preview" description={error} primaryAction={{ label: "Try again", onClick: () => setAttempt((value) => value + 1) }} live="assertive" />
  } else if (data) {
    switch (format) {
      case "pdf":
        content = <PdfReader data={data} zoom={zoom} onError={setError} scrollContainer={scrollContainer} />
        break
      case "pptx":
        content = <Suspense fallback={<Loading />}><PresentationReader data={data} zoom={zoom} scrollContainer={scrollContainer} onError={setError} /></Suspense>
        break
      case "docx":
        content = <OfficeReader data={data} zoom={zoom} onError={setError} />
        break
      case "txt":
        content = <TextReader data={data} zoom={zoom} />
        break
      default:
        content = <StatePanel title="Preview unavailable" description="Download this file to open it." />
    }
  }

  return <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
    <DialogContent className={cn(
      "flex h-dvh max-h-dvh w-full max-w-6xl flex-col gap-2 overflow-hidden p-3",
      "max-sm:inset-0 max-sm:translate-x-0 max-sm:translate-y-0 max-sm:rounded-none max-sm:border-0",
      "max-sm:pb-[max(0.75rem,env(safe-area-inset-bottom))] max-sm:pt-[max(0.75rem,env(safe-area-inset-top))]",
      "sm:h-[90dvh] sm:max-h-[90dvh] sm:w-[calc(100%-2rem)] sm:gap-3 sm:p-6",
      "[&>button:last-child]:right-2 [&>button:last-child]:top-[max(0.5rem,env(safe-area-inset-top))]",
      "[&>button:last-child]:grid [&>button:last-child]:size-11 [&>button:last-child]:place-items-center",
      "sm:[&>button:last-child]:right-3 sm:[&>button:last-child]:top-3",
    )}>
      <DialogHeader className="min-w-0 pr-11">
        <DialogTitle className="truncate" title={file.name}>{file.name}</DialogTitle>
        <DialogDescription>{format === "pptx" ? "Slide preview. Some fonts, effects, and media may differ from PowerPoint." : "Read this file in the app."}</DialogDescription>
      </DialogHeader>
      <div className="flex shrink-0 items-center gap-2 border-b pb-2 sm:pb-3" role="toolbar" aria-label="Reader zoom">
        <Button variant="outline" size="sm" className="h-11 w-11 px-0 sm:h-9 sm:w-10" aria-label="Zoom out" title="Zoom out" disabled={zoom <= 0.5} onClick={() => setZoom((value) => Math.max(0.5, value - 0.25))}><ZoomOut className="h-4 w-4" /></Button>
        <span className="w-12 text-center text-sm" aria-live="polite">{Math.round(zoom * 100)}%</span>
        <Button variant="outline" size="sm" className="h-11 w-11 px-0 sm:h-9 sm:w-10" aria-label="Zoom in" title="Zoom in" disabled={zoom >= 2} onClick={() => setZoom((value) => Math.min(2, value + 0.25))}><ZoomIn className="h-4 w-4" /></Button>
      </div>
      <div ref={scrollContainer} role="region" aria-label="Document content" tabIndex={0} className="min-h-0 min-w-0 flex-1 overflow-auto overscroll-contain rounded-md border bg-muted/30">
        {content}
      </div>
    </DialogContent>
  </Dialog>
}

function Loading() { return <div role="status" className="flex items-center justify-center gap-2 p-6 text-sm text-muted-foreground sm:p-10"><Loader2 className="h-4 w-4 animate-spin" />Loading document...</div> }

function TextReader({ data, zoom }: { data: ArrayBuffer; zoom: number }) {
  const content = useMemo(() => new TextDecoder().decode(data), [data])
  return <pre className="whitespace-pre-wrap wrap-anywhere p-4 leading-relaxed sm:p-6" style={{ fontSize: `${0.875 * zoom}rem` }}>{content}</pre>
}

function PdfReader({ data, zoom, onError, scrollContainer }: { data: ArrayBuffer; zoom: number; onError: (message: string) => void; scrollContainer: React.RefObject<HTMLDivElement> }) {
  const [document, setDocument] = useState<import("pdfjs-dist").PDFDocumentProxy | null>(null)
  const [aspectRatio, setAspectRatio] = useState(792 / 612)
  const [width, setWidth] = useState<number | null>(null)
  const container = useRef<HTMLDivElement>(null)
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
      const firstPage = await result.getPage(1)
      const viewport = firstPage.getViewport({ scale: 1 })
      if (!disposed) { setAspectRatio(viewport.height / viewport.width); setDocument(result) }
    })().catch(() => { if (!disposed) onError("This PDF could not be opened. It may be damaged or password-protected.") })
    return () => { disposed = true; void task?.destroy() }
  }, [data, onError])
  useEffect(() => {
    if (!container.current) return
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(1, entry.contentRect.width - 16)))
    observer.observe(container.current)
    return () => observer.disconnect()
  }, [])
  return <div ref={container} className="min-h-full">
    {!document || width === null ? <Loading /> : <div className="w-max min-w-full space-y-4 p-2">
      {Array.from({ length: document.numPages }, (_, index) => <PdfPage key={index} document={document} page={index + 1} width={Math.min(width, 1000) * zoom} aspectRatio={aspectRatio} scrollContainer={scrollContainer} onError={onError} />)}
    </div>}
  </div>
}

// Retain the full scrollable page layout, but only rasterize pages near the
// viewport so long documents do not keep hundreds of canvases in memory.
function PdfPage({ document, page, width, aspectRatio, scrollContainer, onError }: {
  document: import("pdfjs-dist").PDFDocumentProxy
  page: number
  width: number
  aspectRatio: number
  scrollContainer: React.RefObject<HTMLDivElement>
  onError: (message: string) => void
}) {
  const container = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const text = useRef<HTMLDivElement>(null)
  const [visible, setVisible] = useState(page === 1)
  const [loaded, setLoaded] = useState(false)
  const [pageRatio, setPageRatio] = useState(aspectRatio)
  useEffect(() => {
    if (!container.current) return
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), { root: scrollContainer.current, rootMargin: "800px 0px" })
    observer.observe(container.current)
    return () => observer.disconnect()
  }, [scrollContainer])
  useEffect(() => {
    if (!visible || !canvas.current || !text.current) return
    let disposed = false
    let render: import("pdfjs-dist").RenderTask | undefined
    let layer: import("pdfjs-dist").TextLayer | undefined
    const canvasElement = canvas.current
    const textElement = text.current
    void (async () => {
      const { TextLayer } = await import("pdfjs-dist")
      const pdfPage = await document.getPage(page)
      if (disposed) return
      const naturalViewport = pdfPage.getViewport({ scale: 1 })
      setPageRatio(naturalViewport.height / naturalViewport.width)
      const viewport = pdfPage.getViewport({ scale: width / naturalViewport.width })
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
      if (!disposed) setLoaded(true)
    })().catch(() => { if (!disposed) onError("This PDF page could not be displayed.") })
    return () => {
      disposed = true
      render?.cancel()
      layer?.cancel()
      canvasElement.width = 0
      canvasElement.height = 0
      textElement.replaceChildren()
      setLoaded(false)
    }
  }, [document, page, width, visible, onError])
  return <section aria-label={`Page ${page} of ${document.numPages}`} className="mx-auto w-fit">
    <h2 className="mb-2 text-center text-xs text-muted-foreground">Page {page} of {document.numPages}</h2>
    <div ref={container} className="relative bg-white text-black shadow-sm" style={{ width, height: width * pageRatio }}>
      {!loaded ? <div className="absolute inset-x-0 top-0"><Loading /></div> : null}
      <canvas ref={canvas} aria-label={`Page ${page}`} />
      <div ref={text} className="textLayer" />
    </div>
  </section>
}

function OfficeReader({ data, zoom, onError }: { data: ArrayBuffer; zoom: number; onError: (message: string) => void }) {
  const frame = useRef<HTMLIFrameElement>(null)
  const [frameHeight, setFrameHeight] = useState(384)
  const [loaded, setLoaded] = useState(false)
  const [ready, setReady] = useState(false)
  useEffect(() => {
    let disposed = false
    if (!ready) return
    void (async () => {
      const office = await import("@/lib/office-reader")
      await office.loadOfficeArchive(data)
      const { renderAsync } = await import("docx-preview")
      const doc = frame.current?.contentDocument
      if (disposed || !doc) return
      const styles = doc.createElement("div")
      const content = doc.createElement("div")
      doc.body.replaceChildren(styles, content)
      await renderAsync(data, content, styles, { useBase64URL: true, renderAltChunks: false, renderComments: false, ignoreWidth: true, ignoreHeight: true, breakPages: false, ignoreLastRenderedPageBreak: true })
      for (const link of Array.from(content.querySelectorAll("a"))) {
        link.removeAttribute("href")
        link.removeAttribute("target")
        link.setAttribute("tabindex", "-1")
      }
      if (!disposed) setLoaded(true)
    })().catch((error: unknown) => { if (!disposed) onError(error instanceof Error ? error.message : "This document could not be displayed.") })
    return () => { disposed = true }
  }, [data, onError, ready])
  useEffect(() => {
    const body = frame.current?.contentDocument?.body
    if (!loaded || !body) return
    body.style.zoom = String(zoom)
    const resize = () => setFrameHeight(Math.max(384, Math.ceil(body.getBoundingClientRect().height) + 24))
    resize()
    const observer = new ResizeObserver(resize)
    observer.observe(body)
    return () => observer.disconnect()
  }, [zoom, loaded])
  return <div className="relative min-h-full">
    {!loaded ? <div className="absolute inset-x-0 top-0"><Loading /></div> : null}
    <iframe ref={frame} title="Word document" sandbox="allow-same-origin" onLoad={() => setReady(true)} style={{ height: frameHeight }} className={`block min-h-96 w-full border-0 bg-white ${loaded ? "" : "invisible"}`}
      srcDoc={'<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data: blob:; style-src \'unsafe-inline\'; font-src data: blob:; base-uri \'none\'; form-action \'none\'"><style>html{overflow-y:hidden}body{margin:0;color:#111;background:white;font-family:Arial,sans-serif}a{pointer-events:none}img,svg{max-width:100%}.docx-wrapper{padding:12px!important;background:#f1f1f1!important}.docx-wrapper>section.docx{width:auto!important;max-width:100%;padding:24px!important;box-sizing:border-box}@media(max-width:40rem){.docx-wrapper{padding:4px!important}.docx-wrapper>section.docx{padding:12px!important;overflow-wrap:anywhere}.docx-wrapper table{max-width:100%}}</style></head><body></body></html>'} />
  </div>
}
