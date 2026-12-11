import { useCallback, useEffect, useRef, useState, type RefObject } from "react"
import { AlignLeft, Loader2, Presentation } from "lucide-react"
import { Button } from "@/components/ui/button"
import { openPresentationView, type PresentationView } from "@/lib/pptx-viewer"
import type { ReadingSlide } from "@/lib/office-reader"

export default function PresentationReader({ data, zoom, scrollContainer, onError }: {
  data: ArrayBuffer
  zoom: number
  scrollContainer: RefObject<HTMLDivElement>
  onError: (message: string) => void
}) {
  const [mode, setMode] = useState<"slides" | "text">("slides")
  const [notice, setNotice] = useState<string | null>(null)
  const showTextFallback = useCallback(() => {
    setNotice("The slide preview could not be displayed. You can read its text below.")
    setMode("text")
  }, [])
  const showContentWarning = useCallback(() => {
    setNotice("Some slide content could not be displayed. Text view and the original download are available.")
  }, [])

  return <div>
    <div className="sticky top-0 z-10 flex flex-wrap items-center gap-2 border-b bg-popover p-2" role="group" aria-label="Presentation view">
      <Button variant={mode === "slides" ? "secondary" : "ghost"} size="sm" className="h-11 min-w-11 sm:h-9" aria-label="Slides" aria-pressed={mode === "slides"} title="Slides" onClick={() => { setNotice(null); setMode("slides") }}>
        <Presentation className="h-4 w-4 sm:hidden" />
        <span className="hidden sm:inline">Slides</span>
      </Button>
      <Button variant={mode === "text" ? "secondary" : "ghost"} size="sm" className="h-11 min-w-11 sm:h-9" aria-label="Text view" aria-pressed={mode === "text"} title="Text view" onClick={() => setMode("text")}>
        <AlignLeft className="h-4 w-4 sm:hidden" />
        <span className="hidden sm:inline">Text view</span>
      </Button>
    </div>
    {notice ? <p role="status" className="border-b px-4 py-3 text-sm text-muted-foreground">{notice}</p> : null}
    {mode === "slides" ? <VisualSlides data={data} zoom={zoom} scrollContainer={scrollContainer} onFailure={showTextFallback} onContentError={showContentWarning} /> : <SlideText data={data} zoom={zoom} onError={onError} />}
  </div>
}

function VisualSlides({ data, zoom, scrollContainer, onFailure, onContentError }: {
  data: ArrayBuffer
  zoom: number
  scrollContainer: RefObject<HTMLDivElement>
  onFailure: () => void
  onContentError: () => void
}) {
  const host = useRef<HTMLDivElement>(null)
  const viewer = useRef<PresentationView | null>(null)
  const latestZoom = useRef(zoom)
  const [loading, setLoading] = useState(true)
  useEffect(() => {
    const controller = new AbortController()
    const element = host.current
    const scrollElement = scrollContainer.current
    if (!element || !scrollElement) return
    setLoading(true)
    void openPresentationView(data, element, scrollElement, latestZoom.current * 100, controller.signal, onContentError).then(async (instance) => {
      if (controller.signal.aborted) { instance.destroy(); return }
      viewer.current = instance
      await instance.setZoom(latestZoom.current * 100)
      if (!controller.signal.aborted) setLoading(false)
    }).catch(() => { if (!controller.signal.aborted) onFailure() })
    return () => { controller.abort(); viewer.current?.destroy(); viewer.current = null }
  }, [data, scrollContainer, onFailure, onContentError])
  useEffect(() => {
    latestZoom.current = zoom
    void viewer.current?.setZoom(zoom * 100).catch(onFailure)
  }, [zoom, onFailure])
  return <div className="p-2 sm:p-3">
    {loading ? <ReaderLoading /> : null}
    <div ref={host} role="region" aria-label="Presentation slides" aria-busy={loading} className="w-full text-black" />
  </div>
}

function ReaderLoading() { return <div role="status" className="flex items-center justify-center gap-2 p-10 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading slides...</div> }

function SlideText({ data, zoom, onError }: { data: ArrayBuffer; zoom: number; onError: (message: string) => void }) {
  const [slides, setSlides] = useState<ReadingSlide[] | null>(null)
  useEffect(() => {
    let disposed = false
    void import("@/lib/office-reader").then(({ readPresentation }) => readPresentation(data)).then((result) => { if (!disposed) setSlides(result) }).catch((error: unknown) => {
      if (!disposed) onError(error instanceof Error ? error.message : "This presentation could not be displayed.")
    })
    return () => { disposed = true }
  }, [data, onError])
  return <div className="p-2 sm:p-3" style={{ zoom }}>
    {!slides ? <ReaderLoading /> : slides.map((slide, index) => <article key={index} aria-label={`Slide ${index + 1}`} className="mx-auto mb-4 max-w-3xl rounded-md border bg-background p-4 text-foreground shadow-sm sm:p-6">
      <h2 className="mb-4 text-sm font-semibold text-muted-foreground">Slide {index + 1} of {slides.length}</h2>
      {slide.blocks.length ? slide.blocks.map((block, position) => block.kind === "text" ? <p key={position} className="mb-3 whitespace-pre-wrap break-words leading-relaxed">{block.text}</p> : <img key={position} src={block.url} alt={block.alt} loading="lazy" className="my-4 max-h-[600px] max-w-full object-contain" />) : <p className="text-sm text-muted-foreground">This slide has no readable text or supported images. Download the original to see its full content.</p>}
    </article>)}
  </div>
}
