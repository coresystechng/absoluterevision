import { useEffect, useRef, type ReactNode } from "react"
import { FileUp, LogIn, Menu, MessageCircle, Search, X } from "lucide-react"
import { Link, useLocation } from "react-router-dom"

import { cn } from "@/lib/utils"
import logoImage from "../../img/icon.png"

function MobileNavigation() {
  const menu = useRef<HTMLDetailsElement>(null)

  useEffect(() => {
    const disclosure = menu.current!
    const desktop = window.matchMedia("(min-width: 48rem)")
    const close = () => { disclosure.open = false }
    const closeOutside = (event: Event) => {
      if (disclosure.open && !disclosure.contains(event.target as Node)) close()
    }
    const escape = (event: KeyboardEvent) => {
      if (disclosure.open && event.key === "Escape") {
        close()
        disclosure.querySelector("summary")?.focus()
      }
    }
    desktop.addEventListener("change", close)
    document.addEventListener("pointerdown", closeOutside)
    document.addEventListener("focusin", closeOutside)
    document.addEventListener("keydown", escape)
    return () => {
      desktop.removeEventListener("change", close)
      document.removeEventListener("pointerdown", closeOutside)
      document.removeEventListener("focusin", closeOutside)
      document.removeEventListener("keydown", escape)
    }
  }, [])

  const linkClass = "flex min-h-12 items-center gap-3 rounded-lg px-3 hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring active:bg-accent"

  return (
    <details ref={menu} className="group relative md:hidden">
      <summary
        aria-label="Menu"
        className="flex size-11 cursor-pointer list-none items-center justify-center rounded-lg text-primary hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring group-open:bg-accent [&::-webkit-details-marker]:hidden"
      >
        <Menu aria-hidden="true" className="size-6 group-open:hidden" />
        <X aria-hidden="true" className="hidden size-6 group-open:block" />
      </summary>
      <nav
        aria-label="Primary"
        className="absolute right-0 top-full z-50 mt-2 grid max-h-[calc(100dvh-5rem)] w-72 max-w-[calc(100vw-2rem)] gap-1 overflow-y-auto rounded-xl border bg-popover p-2 text-sm font-medium text-popover-foreground shadow-lg"
        onClick={(event) => {
          if ((event.target as Element).closest("a") && menu.current) menu.current.open = false
        }}
      >
        <Link to="/document-upload" className={cn(linkClass, "bg-primary text-primary-foreground hover:bg-primary-hover active:bg-primary-active")}>
          <FileUp aria-hidden="true" className="size-5" />Submit a Manuscript
        </Link>
        <Link to="/track-assignment" className={linkClass}>
          <Search aria-hidden="true" className="size-5 text-primary" />Track Assignment
        </Link>
        <Link to="/login" className={linkClass}>
          <LogIn aria-hidden="true" className="size-5 text-primary" />Login
        </Link>
        <a href="/#contact" className={linkClass}>
          <MessageCircle aria-hidden="true" className="size-5 text-primary" />Contact Us
        </a>
      </nav>
    </details>
  )
}

export function PublicHeader({ children, className, containerClassName }: {
  children: ReactNode
  className?: string
  containerClassName?: string
}) {
  const { pathname } = useLocation()
  const brand = (
    <>
      <img src={logoImage} alt="" className="size-11 shrink-0 object-contain md:size-8" />
      <span className="sr-only md:not-sr-only">Absolute Revision</span>
    </>
  )
  const brandClass = "flex items-center gap-2 rounded-md font-semibold focus-visible:outline-2 focus-visible:outline-ring"

  return (
    <header className={cn("relative z-40 border-b bg-surface-raised", className)}>
      <div className={cn("mx-auto flex h-16 max-w-6xl items-center justify-between px-4", containerClassName)}>
        {pathname === "/"
          ? <a href="#top" className={brandClass}>{brand}</a>
          : <Link to="/" className={brandClass}>{brand}</Link>}
        <div className="hidden md:contents">{children}</div>
        <MobileNavigation />
      </div>
    </header>
  )
}
