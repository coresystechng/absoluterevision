import { useCallback, useEffect, useRef, useState } from "react"
import { format } from "date-fns"
import { Send } from "lucide-react"
import { toast } from "sonner"

import {
  addAdminNote,
  addAssignmentComment,
  approveAssignmentReview,
  decideDeadlineExtension,
  flagAssignmentBlocked,
  getAssignmentThread,
  requestAssignmentRevision,
  requestDeadlineExtension,
  resolveAssignmentBlock,
  submitAssignmentReview,
  withdrawAssignmentReview,
} from "@/api/assignment-collaboration"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { blockedReasonLabels, blockedReasons } from "@/lib/permissions"
import { getFinalWorkflowStage } from "@/lib/assignment-workflows"
import { normalizeAssignmentType } from "@/lib/assignment-types"
import type { Assignment } from "@/types"

type ThreadComment = {
  id: number
  parent_id: number | null
  user_id: string
  body: string
  actor_name: string
  created_at: string
}

type AdminNote = { id: number; body: string; actor_name: string; created_at: string }
type ExtensionRequest = {
  id: number
  requested_due_date: string
  reason: string
  status: string
}

export function AssignmentCollaborationPanel({
  assignment,
  userId,
  canCollaborate,
  canManage,
  onChanged,
}: {
  assignment: Assignment
  userId: string
  canCollaborate: boolean
  canManage: boolean
  onChanged: () => void | Promise<void>
}) {
  const [comments, setComments] = useState<ThreadComment[]>([])
  const [notes, setNotes] = useState<AdminNote[]>([])
  const [extensions, setExtensions] = useState<ExtensionRequest[]>([])
  const [comment, setComment] = useState("")
  const [replyTo, setReplyTo] = useState<number | null>(null)
  const composer = useRef<HTMLTextAreaElement>(null)
  const messageList = useRef<HTMLDivElement>(null)
  const [sending, setSending] = useState(false)
  const [note, setNote] = useState("")
  const [revision, setRevision] = useState("")
  const [blockReason, setBlockReason] = useState<(typeof blockedReasons)[number]>("missing-lecture-materials")
  const [blockMessage, setBlockMessage] = useState("")
  const [requestedDate, setRequestedDate] = useState("")
  const extensionDate = requestedDate || format(new Date(), "yyyy-MM-dd")
  const [extensionReason, setExtensionReason] = useState("")
  const [error, setError] = useState(false)
  const [loading, setLoading] = useState(true)
  const finalStage = getFinalWorkflowStage(normalizeAssignmentType(assignment.category))
  const canSubmitReview = canCollaborate && assignment.status === "ongoing" && assignment.progressStage === finalStage && assignment.reviewState !== "awaiting-review"

  const load = useCallback(async () => {
    if (!canCollaborate && !canManage) {
      setLoading(false)
      return
    }
    setLoading(true)
    setError(false)
    try {
      const thread = await getAssignmentThread(assignment.id)
      setComments(thread.comments ?? [])
      setNotes(thread.notes ?? [])
      setExtensions(thread.extensions ?? [])
    } catch {
      setError(true)
    } finally {
      setLoading(false)
    }
  }, [assignment.id, canCollaborate, canManage])

  useEffect(() => { void load() }, [load])
  useEffect(() => {
    const list = messageList.current
    if (list) list.scrollTop = list.scrollHeight
  }, [comments])

  const run = async (work: () => Promise<unknown>, success: string) => {
    try {
      await work()
      await load()
      await onChanged()
      toast.success(success)
    } catch (caught) {
      toast.error(caught instanceof Error ? caught.message : "Something went wrong. Try again.")
    }
  }

  if (!canCollaborate && !canManage) return null

  return (
    <Card>
      <CardHeader><CardTitle>Collaboration</CardTitle></CardHeader>
      <CardContent className="grid grid-cols-1 gap-5">
        <div className="flex flex-wrap gap-2">
          {assignment.reviewState === "awaiting-review" ? <Badge variant="warning">Awaiting Review</Badge> : null}
          {assignment.reviewState === "revision-requested" ? <Badge variant="danger">Revision Requested</Badge> : null}
          {assignment.blocked ? <Badge variant="danger">Blocked</Badge> : null}
        </div>
        {loading ? <p className="text-sm text-muted-foreground">Loading collaboration…</p> : null}
        {error ? <p role="alert" className="text-sm text-danger-foreground">Could not load comments and requests.</p> : null}

        {canSubmitReview ? (
          <Button type="button" onClick={() => void run(() => submitAssignmentReview(assignment.id), "Submitted for review")}>
            Submit for review
          </Button>
        ) : null}
        {assignment.reviewState === "awaiting-review" && canCollaborate && !canManage ? (
          <Button type="button" variant="outline" onClick={() => void run(() => withdrawAssignmentReview(assignment.id), "Review request withdrawn")}>
            Withdraw review request
          </Button>
        ) : null}
        {canManage && assignment.reviewState === "awaiting-review" ? (
          <div className="grid gap-3">
            <Button type="button" onClick={() => void run(() => approveAssignmentReview(assignment.id, assignment.reviewRevision ?? 0), "Assignment approved")}>
              Approve and complete
            </Button>
            <Label htmlFor="revision-explanation">Request revisions</Label>
            <Input id="revision-explanation" value={revision} onChange={(event) => setRevision(event.target.value)} placeholder="Explain what needs to change" />
            <Button type="button" variant="outline" onClick={() => void run(() => requestAssignmentRevision(assignment.id, assignment.reviewRevision ?? 0, revision), "Revisions requested")}>
              Request revisions
            </Button>
          </div>
        ) : null}

        {canCollaborate && assignment.status !== "completed" ? (
          <div className="grid gap-2">
            <Label htmlFor="block-reason">Report an issue</Label>
            <Select value={blockReason} onValueChange={(value) => setBlockReason(value as typeof blockReason)}>
              <SelectTrigger id="block-reason"><SelectValue /></SelectTrigger>
              <SelectContent>
                {blockedReasons.map((reason) => <SelectItem key={reason} value={reason}>{blockedReasonLabels[reason]}</SelectItem>)}
              </SelectContent>
            </Select>
            <Input value={blockMessage} onChange={(event) => setBlockMessage(event.target.value)} placeholder="Optional explanation. Do not include passwords." />
            <Button type="button" variant="outline" onClick={() => void run(() => flagAssignmentBlocked(assignment.id, blockReason, blockMessage), "Issue reported")}>
              Report an issue
            </Button>
            {canManage && assignment.blocked ? (
              <Button type="button" variant="outline" onClick={() => void run(() => resolveAssignmentBlock(assignment.id), "Blocker resolved")}>
                Resolve blocker
              </Button>
            ) : null}
          </div>
        ) : null}

        {canCollaborate && assignment.status !== "completed" ? (
          <div className="grid grid-cols-1 gap-2">
            <Label htmlFor="extension-date">Request deadline extension</Label>
            <Input id="extension-date" type="date" className="min-w-0 max-w-full appearance-none [&::-webkit-date-and-time-value]:text-left" value={extensionDate} onChange={(event) => setRequestedDate(event.target.value)} />
            <Input value={extensionReason} onChange={(event) => setExtensionReason(event.target.value)} placeholder="Why the deadline needs to change" />
            <Button type="button" variant="outline" onClick={() => void run(async () => {
              await requestDeadlineExtension(assignment.id, extensionDate, assignment.dueTime, extensionReason)
              setRequestedDate("")
              setExtensionReason("")
            }, "Extension requested")}>
              Request extension
            </Button>
            {extensions.filter((item) => item.status === "pending").map((item) => (
              <div key={item.id} className="rounded-md border p-3 text-sm">
                <p>Pending request for {String(item.requested_due_date).slice(0, 10)}: {item.reason}</p>
                {canManage ? (
                  <div className="mt-2 flex gap-2">
                    <Button type="button" size="sm" onClick={() => void run(() => decideDeadlineExtension(assignment.id, item.id, "approved"), "Extension approved")}>Approve</Button>
                    <Button type="button" size="sm" variant="outline" onClick={() => void run(() => decideDeadlineExtension(assignment.id, item.id, "rejected"), "Extension declined")}>Reject</Button>
                  </div>
                ) : <p className="mt-1 text-muted-foreground">The original deadline stays in place until an admin decides.</p>}
              </div>
            ))}
          </div>
        ) : null}

        <section className="grid grid-cols-1 gap-3" aria-labelledby="assignment-comments">
          <h3 id="assignment-comments" className="text-sm font-medium">Comments</h3>
          <div className="min-w-0 rounded-lg border bg-surface-inset">
            <div ref={messageList} tabIndex={comments.length ? 0 : undefined} role="region" aria-label="Comment history" className="grid max-h-96 gap-3 overflow-y-auto p-3">
              {comments.length === 0 ? <p className="text-sm text-muted-foreground">No comments yet.</p> : comments.map((item) => {
                const ownMessage = item.user_id === userId
                const parent = comments.find((entry) => entry.id === item.parent_id)
                return (
                  <div key={item.id} className={`grid min-w-0 max-w-[90%] gap-1 rounded-xl border px-3 py-2 text-sm wrap-anywhere ${ownMessage ? "justify-self-end rounded-br-sm bg-accent" : "justify-self-start rounded-bl-sm bg-card"}`}>
                    <p className="text-xs font-medium">{ownMessage ? "You" : item.actor_name}</p>
                    {parent ? <p className="border-l-2 pl-2 text-xs text-muted-foreground">Reply to {parent.actor_name}<span className="line-clamp-1">{parent.body}</span></p> : null}
                    <p className="whitespace-pre-wrap">{item.body}</p>
                    <div className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                      <time dateTime={item.created_at}>{format(new Date(item.created_at), "d MMM, h:mm a")}</time>
                      <Button type="button" variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => { setReplyTo(item.id); composer.current?.focus() }}>Reply</Button>
                    </div>
                  </div>
                )
              })}
            </div>
            <form className="grid gap-2 border-t p-3" onSubmit={(event) => {
              event.preventDefault()
              if (!comment.trim() || sending) return
              setSending(true)
              void run(async () => {
                await addAssignmentComment(assignment.id, comment, replyTo)
                setComment("")
                setReplyTo(null)
              }, "Comment added").finally(() => setSending(false))
            }}>
              <Label htmlFor="assignment-comment" className="sr-only">{replyTo ? "Reply to comment" : "Write a comment"}</Label>
              {replyTo ? <p className="text-xs wrap-anywhere text-muted-foreground">Replying to {comments.find((item) => item.id === replyTo)?.actor_name ?? "a comment"}. <button type="button" className="underline" onClick={() => setReplyTo(null)}>Cancel reply</button></p> : null}
              <div className="flex items-end gap-2">
                <Textarea ref={composer} id="assignment-comment" rows={2} className="min-h-11 min-w-0 resize-none bg-card" value={comment} onChange={(event) => setComment(event.target.value)} disabled={sending} placeholder="Write a message. Use @name to mention someone." />
                <Button type="submit" size="icon" className="h-11 w-11 shrink-0" aria-label="Send comment" disabled={!comment.trim() || sending}><Send className="size-4" /></Button>
              </div>
            </form>
          </div>
        </section>

        {canManage ? (
          <div className="grid gap-2">
            <h3 className="text-sm font-medium">Private admin notes</h3>
            {notes.length === 0 ? <p className="text-sm text-muted-foreground">No private notes yet.</p> : notes.map((item) => (
              <p key={item.id} className="rounded-md border p-3 text-sm text-muted-foreground">{item.body}</p>
            ))}
            <Input value={note} onChange={(event) => setNote(event.target.value)} placeholder="Visible only to admins" />
            <Button type="button" variant="outline" onClick={() => void run(async () => { await addAdminNote(assignment.id, note); setNote("") }, "Private note saved")}>
              Save private note
            </Button>
          </div>
        ) : null}
      </CardContent>
    </Card>
  )
}
