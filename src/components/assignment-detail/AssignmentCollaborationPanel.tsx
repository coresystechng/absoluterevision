import { useCallback, useEffect, useState } from "react"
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
import { blockedReasonLabels, blockedReasons } from "@/lib/permissions"
import { getFinalWorkflowStage } from "@/lib/assignment-workflows"
import { normalizeAssignmentType } from "@/lib/assignment-types"
import type { Assignment } from "@/types"

type ThreadComment = {
  id: number
  parent_id: number | null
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
  canCollaborate,
  canManage,
  onChanged,
}: {
  assignment: Assignment
  canCollaborate: boolean
  canManage: boolean
  onChanged: () => void | Promise<void>
}) {
  const [comments, setComments] = useState<ThreadComment[]>([])
  const [notes, setNotes] = useState<AdminNote[]>([])
  const [extensions, setExtensions] = useState<ExtensionRequest[]>([])
  const [comment, setComment] = useState("")
  const [replyTo, setReplyTo] = useState<number | null>(null)
  const [note, setNote] = useState("")
  const [revision, setRevision] = useState("")
  const [blockReason, setBlockReason] = useState<(typeof blockedReasons)[number]>("missing-lecture-materials")
  const [blockMessage, setBlockMessage] = useState("")
  const [extensionDate, setExtensionDate] = useState("")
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
      <CardContent className="grid gap-5">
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
            <Label htmlFor="block-reason">Flag as blocked</Label>
            <Select value={blockReason} onValueChange={(value) => setBlockReason(value as typeof blockReason)}>
              <SelectTrigger id="block-reason"><SelectValue /></SelectTrigger>
              <SelectContent>
                {blockedReasons.map((reason) => <SelectItem key={reason} value={reason}>{blockedReasonLabels[reason]}</SelectItem>)}
              </SelectContent>
            </Select>
            <Input value={blockMessage} onChange={(event) => setBlockMessage(event.target.value)} placeholder="Optional explanation. Do not include passwords." />
            <Button type="button" variant="outline" onClick={() => void run(() => flagAssignmentBlocked(assignment.id, blockReason, blockMessage), "Assignment flagged as blocked")}>
              Flag as blocked
            </Button>
            {canManage && assignment.blocked ? (
              <Button type="button" variant="outline" onClick={() => void run(() => resolveAssignmentBlock(assignment.id), "Blocker resolved")}>
                Resolve blocker
              </Button>
            ) : null}
          </div>
        ) : null}

        {canCollaborate && assignment.status !== "completed" ? (
          <div className="grid gap-2">
            <Label htmlFor="extension-date">Request deadline extension</Label>
            <Input id="extension-date" type="date" value={extensionDate} onChange={(event) => setExtensionDate(event.target.value)} />
            <Input value={extensionReason} onChange={(event) => setExtensionReason(event.target.value)} placeholder="Why the deadline needs to change" />
            <Button type="button" variant="outline" onClick={() => void run(() => requestDeadlineExtension(assignment.id, extensionDate, assignment.dueTime, extensionReason), "Extension requested")}>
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

        <div className="grid gap-3">
          <h3 className="text-sm font-medium">Comments</h3>
          {comments.length === 0 ? <p className="text-sm text-muted-foreground">No comments yet.</p> : comments.map((item) => (
            <div key={item.id} className={`rounded-md border p-3 text-sm ${item.parent_id ? "ml-4" : ""}`}>
              <p className="font-medium">{item.actor_name}</p>
              <p className="mt-1 whitespace-pre-wrap text-muted-foreground">{item.body}</p>
              <Button type="button" variant="ghost" size="sm" className="mt-2 px-0" onClick={() => setReplyTo(item.id)}>
                Reply
              </Button>
            </div>
          ))}
          <Label htmlFor="assignment-comment">{replyTo ? "Reply to comment" : "Add a comment or reply"}</Label>
          {replyTo ? <p className="text-xs text-muted-foreground">Replying to comment #{replyTo}. <button type="button" className="underline" onClick={() => setReplyTo(null)}>Cancel reply</button></p> : null}
          <Input id="assignment-comment" value={comment} onChange={(event) => setComment(event.target.value)} placeholder="Ask a question or share an update. Use @name to mention a teammate." />
          <Button type="button" onClick={() => void run(async () => { await addAssignmentComment(assignment.id, comment, replyTo); setComment(""); setReplyTo(null) }, "Comment added")}>
            Send comment
          </Button>
        </div>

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
