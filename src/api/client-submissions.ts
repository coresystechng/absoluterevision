import { getNeonAuthClient } from "@/lib/auth"
import { requestNotificationPushFlush } from "@/api/notification-push"
import { notificationsChangedEvent } from "@/api/notifications"
import type { ClientSubmissionsPage, SubmissionAssignmentInput } from "../../shared/client-submissions"

export class ClientSubmissionsError extends Error {
  constructor(message: string, public status: number) { super(message) }
}

async function requestResponse(url: string, options: RequestInit = {}) {
  const session = await getNeonAuthClient().getSession()
  const token = session.data?.session?.token
  if (!token) throw new ClientSubmissionsError("Sign in to access client submissions.", 401)
  const response = await fetch(url, {
    ...options,
    cache: "no-store",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
  })
  if (!response.ok) {
    const data = await response.json().catch(() => null)
    throw new ClientSubmissionsError(data?.error ?? "Client submissions are temporarily unavailable.", response.status)
  }
  return response
}

async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const response = await requestResponse(url, options)
  const data = await response.json().catch(() => null)
  if (!data) throw new ClientSubmissionsError("The server returned an invalid response.", 502)
  return data as T
}

export function getClientSubmissions(input: { search: string; status: string; cursor?: string | null }) {
  const params = new URLSearchParams({ search: input.search, status: input.status })
  if (input.cursor) params.set("cursor", input.cursor)
  return request<ClientSubmissionsPage>(`/api/client-submissions?${params}`)
}

export function getClientSubmissionDownloadUrl(submissionId: string, fileIndex: number) {
  const params = new URLSearchParams({ action: "download", submissionId, fileIndex: String(fileIndex) })
  return request<{ url: string }>(`/api/client-submissions?${params}`)
}

export async function readClientSubmissionFile(submissionId: string, fileIndex: number, signal: AbortSignal) {
  const params = new URLSearchParams({ action: "read", submissionId, fileIndex: String(fileIndex) })
  const response = await requestResponse(`/api/client-submissions?${params}`, { signal })
  return response.arrayBuffer()
}

export async function convertClientSubmission(input: SubmissionAssignmentInput) {
  const result = await request<{ assignmentId: number }>("/api/client-submissions", { method: "POST", body: JSON.stringify(input) })
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(notificationsChangedEvent))
    requestNotificationPushFlush(result.assignmentId)
  }
  return result
}


export function getNewClientSubmissionsCount(signal?: AbortSignal) {
  return request<{ count: number }>("/api/client-submissions?action=count", { signal })
}
