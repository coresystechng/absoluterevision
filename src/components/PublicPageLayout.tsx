import { PublicFooter } from "@/components/PublicFooter"
import type { ReactNode } from "react"
import { Link } from "react-router-dom"
import { Button } from "@/components/ui/button"
import { PublicHeader } from "@/components/PublicHeader"

export function PublicPageLayout({ children }: { children: ReactNode }) {
  return <div id="top" className="min-h-screen bg-background text-foreground">
    <PublicHeader>
      <nav aria-label="Primary" className="flex items-center gap-4 text-sm">
        <Link to="/track-assignment" className="underline-offset-4 hover:underline">Track assignment</Link>
        <Button asChild size="sm"><Link to="/document-upload">Submit a manuscript</Link></Button>
      </nav>
    </PublicHeader>
    <main className="mx-auto max-w-6xl px-4 py-12 sm:py-20">{children}</main>
    <PublicFooter />
  </div>
}
