import { cn } from "@/lib/utils"

export function StatusDot({ className }: { className?: string }) {
  return <span aria-hidden="true" className={cn("inline-block size-2 shrink-0 rounded-full bg-destructive", className)} />
}
