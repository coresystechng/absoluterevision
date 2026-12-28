import { useCallback, useEffect, useRef, useState } from "react"
import { Link, useNavigate } from "react-router-dom"
import { ArrowLeft, Bell, CheckCheck, Inbox, Loader2, RefreshCw, X } from "lucide-react"
import { format } from "date-fns"
import { toast } from "sonner"

import { createNotificationsClient, notificationsChangedEvent, type NotificationItem, type NotificationPage } from "@/api/notifications"
import { Navbar } from "@/components/Navbar"
import { StatePanel } from "@/components/StatePanel"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { StatusDot } from "@/components/ui/status-dot"
import type { AuthUser } from "@/types"

function formatNotificationDate(value: string) {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : format(date, "d MMM, h:mm a")
}

function notificationLink(item: NotificationItem) {
  if (item.type === "submission.ready") return "/client-submissions"
  if (
    item.type !== "assignment.status-changed" &&
    item.type !== "assignment.progress-changed" &&
    item.type !== "assignment.details-changed" &&
    item.type !== "assignment.created" &&
    item.type !== "assignment.reassigned" &&
    item.type !== "assignment.handoff" &&
    item.type !== "assignment.deadline-reminder" &&
    item.type !== "assignment.overdue" &&
    item.type !== "assignment.comment" &&
    item.type !== "assignment.mention" &&
    item.type !== "assignment.file-uploaded"
  ) return null

  // Notifbox exposes the event key but has no dedicated assignment ID field.
  const [type, assignmentId, transitionId, ...extra] = item.eventKey.split(":")
  const legacyCommentKey = (type === "assignment.comment" || type === "assignment.mention") &&
    extra.length === 1 && /^\d+$/.test(extra[0])
  if (type !== item.type || !assignmentId || !/^[1-9]\d*$/.test(assignmentId) || !Number.isSafeInteger(Number(assignmentId)) || !transitionId || (extra.length && !legacyCommentKey)) return null
  return `/assignments/${assignmentId}`
}

function notifyChanged() {
  window.dispatchEvent(new Event(notificationsChangedEvent))
}

export function Notifications({ user, onSignOut }: { user: AuthUser; onSignOut: () => void | Promise<void> }) {
  const navigate = useNavigate()
  const [page, setPage] = useState<NotificationPage | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState<Error | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const requestId = useRef(0)
  const mutationInFlight = useRef(false)

  const load = useCallback(async (cursor?: string | null) => {
    if (mutationInFlight.current) return
    const request = ++requestId.current
    setIsLoading(true)
    setError(null)
    try {
      const result = await createNotificationsClient().getInboxPage({ limit: 25, cursor: cursor ?? undefined })
      if (request !== requestId.current) return
      setPage((previous) => cursor && previous ? { ...result, items: [...previous.items, ...result.items] } : result)
    } catch (caught) {
      if (request === requestId.current) setError(caught instanceof Error ? caught : new Error("Could not load notifications."))
    } finally {
      if (request === requestId.current) setIsLoading(false)
    }
  }, [])

  useEffect(() => {
    setPage(null)
    void load()
    return () => { requestId.current += 1 }
  }, [load, user.id])

  const runAction = async (id: string, action: "markRead" | "dismiss") => {
    if (mutationInFlight.current) return
    const request = requestId.current
    mutationInFlight.current = true
    setBusy(`${action}:${id}`)
    try {
      const client = createNotificationsClient()
      const changed = action === "markRead" ? await client.markRead(id) : await client.dismiss(id)
      if (request !== requestId.current) return
      if (!changed) {
        toast.info("That notification is no longer available. Refreshing the inbox.")
        mutationInFlight.current = false
        setBusy(null)
        await load()
        return
      }
      setPage((current) => current ? {
        ...current,
        items: action === "dismiss" ? current.items.filter((item) => item.id !== id) : current.items.map((item) => item.id === id ? { ...item, readAt: item.readAt ?? new Date().toISOString() } : item),
      } : current)
      notifyChanged()
    } catch (caught) {
      if (request === requestId.current) toast.error(caught instanceof Error ? caught.message : "Could not update this notification.")
    } finally {
      mutationInFlight.current = false
      if (request === requestId.current) setBusy(null)
    }
  }

  const markAllRead = async () => {
    if (mutationInFlight.current) return
    const request = requestId.current
    mutationInFlight.current = true
    setBusy("all")
    try {
      await createNotificationsClient().markAllRead()
      if (request !== requestId.current) return
      setPage((current) => current ? { ...current, items: current.items.map((item) => ({ ...item, readAt: item.readAt ?? new Date().toISOString() })) } : current)
      notifyChanged()
    } catch (caught) {
      if (request === requestId.current) toast.error(caught instanceof Error ? caught.message : "Could not mark notifications as read.")
    } finally {
      mutationInFlight.current = false
      if (request === requestId.current) setBusy(null)
    }
  }

  const openNotification = async (item: NotificationItem, href: string) => {
    if (item.readAt) {
      navigate(href)
      return
    }
    const request = requestId.current
    mutationInFlight.current = true
    setBusy(`open:${item.id}`)
    try {
      const changed = await createNotificationsClient().markRead(item.id)
      if (request !== requestId.current) return
      if (!changed) {
        toast.info("That notification is no longer available. Refreshing the inbox.")
        mutationInFlight.current = false
        setBusy(null)
        await load()
        return
      }
      setPage((current) => current ? { ...current, items: current.items.map((entry) => entry.id === item.id ? { ...entry, readAt: entry.readAt ?? new Date().toISOString() } : entry) } : current)
      notifyChanged()
      navigate(href)
    } catch (caught) {
      if (request === requestId.current) toast.error(caught instanceof Error ? caught.message : "Could not open this notification.")
    } finally {
      mutationInFlight.current = false
      if (request === requestId.current) setBusy(null)
    }
  }

  return (
    <div className="min-h-screen bg-background">
      <Navbar user={user} onSignOut={onSignOut} />
      <main className="mx-auto grid max-w-4xl grid-cols-1 gap-6 px-4 py-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <Button asChild variant="ghost" size="sm" className="mb-3"><Link to="/dashboard"><ArrowLeft className="h-4 w-4" />Dashboard</Link></Button>
            <h1 className="text-3xl font-semibold">Notifications</h1>
            <p className="mt-2 text-sm text-muted-foreground">Personal updates for your Absolute Revision workspace.</p>
          </div>
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => void load()} disabled={isLoading || busy !== null}><RefreshCw className="h-4 w-4" />Refresh</Button>
            <Button variant="outline" onClick={() => void markAllRead()} disabled={busy !== null || isLoading || !page || (!page.items.some((item) => item.readAt === null) && !page.nextCursor)}><CheckCheck className="h-4 w-4" />Mark all read</Button>
          </div>
        </div>

        {error ? (
          <StatePanel context="page" tone="error" icon={Bell} title="Could not load notifications" description={error.message} primaryAction={{ label: "Try again", onClick: () => void load() }} live="assertive" />
        ) : isLoading && !page ? (
          <div aria-busy="true" aria-label="Loading notifications" className="grid gap-4"><Skeleton className="h-32" /><Skeleton className="h-32" /></div>
        ) : page && page.items.length === 0 && !page.nextCursor ? (
          <StatePanel context="page" icon={Inbox} title="You're all caught up" description="New workspace updates will appear here." />
        ) : (
          <div className="grid gap-4" aria-busy={isLoading || undefined}>
            {page?.items.map((item) => {
              const href = notificationLink(item)
              const opensSubmission = item.type === "submission.ready"
              return (
                <Card key={item.id} className={item.readAt ? undefined : "border-primary/40"}>
                  <CardHeader className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2 p-4 pb-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        {href && opensSubmission ? <button type="button" className="text-left text-lg font-semibold wrap-anywhere underline-offset-4 hover:underline" onClick={() => void openNotification(item, href)} disabled={busy !== null || isLoading}>{item.title}</button> : <h2 className="text-lg font-semibold wrap-anywhere">{item.title}</h2>}
                        <StatusDot className={item.readAt ? "bg-success-foreground" : undefined} />
                        <span className="sr-only">{item.readAt ? "Read" : "Unread"}</span>
                      </div>
                      <time className="block text-xs text-muted-foreground" dateTime={item.createdAt}>{formatNotificationDate(item.createdAt)}</time>
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="-mt-2 -mr-2"
                      disabled={busy !== null || isLoading}
                      onClick={() => void runAction(item.id, "dismiss")}
                      aria-label={`Dismiss ${item.title}`}
                    >
                      {busy === `dismiss:${item.id}` ? <Loader2 className="h-4 w-4 animate-spin" /> : <X className="h-4 w-4" />}
                    </Button>
                  </CardHeader>
                  <CardContent className="grid grid-cols-1 gap-2 px-4 pb-4 pt-0">
                    {item.body ? <p className="whitespace-pre-wrap text-sm leading-5 wrap-anywhere text-muted-foreground">{item.body}</p> : null}
                    <div className="flex flex-wrap items-center gap-2">
                      {href && !opensSubmission ? (
                        <Button asChild size="sm">
                          <Link to={href} aria-disabled={busy !== null || isLoading || undefined} onClick={(event) => {
                            if (busy !== null || isLoading) {
                              event.preventDefault()
                              return
                            }
                            if (item.readAt || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
                            event.preventDefault()
                            void openNotification(item, href)
                          }}>View assignment</Link>
                        </Button>
                      ) : null}
                      {!item.readAt ? <Button variant="ghost" size="sm" disabled={busy !== null || isLoading} onClick={() => void runAction(item.id, "markRead")} aria-label={`Mark ${item.title} as read`}>{busy === `markRead:${item.id}` ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCheck className="h-4 w-4" />}Mark read</Button> : null}
                    </div>
                  </CardContent>
                </Card>
              )
            })}
            {page?.nextCursor ? <Button variant="outline" disabled={isLoading || busy !== null} onClick={() => void load(page.nextCursor)}>{isLoading ? "Loading" : "Load more notifications"}</Button> : null}
          </div>
        )}
      </main>
    </div>
  )
}
