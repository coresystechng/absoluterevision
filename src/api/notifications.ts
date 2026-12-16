import { createInboxClient } from "@clnsdzy/notifbox"

import { getNeonAuthClient } from "@/lib/auth"
import type { InboxItem as NotificationItem, InboxPage as NotificationPage } from "@clnsdzy/notifbox"

export type { NotificationItem, NotificationPage }

export class NotificationsAuthError extends Error {
  constructor() {
    super("Sign in to access notifications.")
    this.name = "NotificationsAuthError"
  }
}

/** Resolve a fresh Neon session for every Notifbox request. */
export async function bearerFetch(input: RequestInfo | URL, init: RequestInit = {}) {
  const session = await getNeonAuthClient().getSession()
  const token = session.data?.session?.token
  if (!token) throw new NotificationsAuthError()

  const headers = new Headers(init.headers)
  headers.set("Authorization", `Bearer ${token}`)
  return fetch(input, { ...init, headers, cache: "no-store", credentials: "same-origin" })
}

export function createNotificationsClient() {
  return createInboxClient({ url: "/api/notifications", fetch: bearerFetch })
}

export function notificationsOwnerUserId() {
  return (import.meta.env.VITE_DROPBOX_OWNER_USER_ID as string | undefined)?.trim() || null
}

export function isNotificationsOwner(userId: string) {
  const ownerId = notificationsOwnerUserId()
  return Boolean(ownerId && userId === ownerId)
}

export const notificationsChangedEvent = "absolute-revision:notifications-changed"
