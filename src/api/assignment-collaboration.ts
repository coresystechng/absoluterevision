import { requestNotificationPushFlush } from "@/api/notification-push"
import { bearerFetch } from "@/api/notifications"

async function collaborationRequest(body: Record<string, unknown>) {
  const response = await bearerFetch("/api/notifications?view=assignment-collaboration", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })
  const result = await response.json().catch(() => null)
  if (!response.ok) {
    throw new Error(typeof result?.error === "string" ? result.error : "Could not update assignment collaboration.")
  }
  return result
}

export function getAssignmentThread(assignmentId: number) {
  return collaborationRequest({ action: "thread", assignmentId })
}

export async function addAssignmentComment(assignmentId: number, body: string, parentId?: number | null) {
  const result = await collaborationRequest({ action: "comment", assignmentId, body, parentId: parentId ?? null })
  requestNotificationPushFlush(assignmentId)
  return result
}

export function addAdminNote(assignmentId: number, body: string) {
  return collaborationRequest({ action: "admin-note", assignmentId, body })
}

export function submitAssignmentReview(assignmentId: number) {
  return collaborationRequest({ action: "submit-review", assignmentId })
}

export function approveAssignmentReview(assignmentId: number, reviewRevision: number) {
  return collaborationRequest({ action: "approve-review", assignmentId, reviewRevision })
}

export function requestAssignmentRevision(assignmentId: number, reviewRevision: number, explanation: string) {
  return collaborationRequest({ action: "request-revision", assignmentId, reviewRevision, explanation })
}

export function withdrawAssignmentReview(assignmentId: number) {
  return collaborationRequest({ action: "withdraw-review", assignmentId })
}

export function flagAssignmentBlocked(assignmentId: number, reason: string, message?: string) {
  return collaborationRequest({ action: "block", assignmentId, reason, message })
}

export function resolveAssignmentBlock(assignmentId: number) {
  return collaborationRequest({ action: "resolve-block", assignmentId })
}

export function requestDeadlineExtension(assignmentId: number, dueDate: string, dueTime: string | null, reason: string) {
  return collaborationRequest({ action: "request-extension", assignmentId, dueDate, dueTime, reason })
}

export function decideDeadlineExtension(assignmentId: number, requestId: number, decision: "approved" | "rejected", note?: string) {
  return collaborationRequest({ action: "decide-extension", assignmentId, requestId, decision, note })
}
