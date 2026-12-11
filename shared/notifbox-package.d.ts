declare module "@clnsdzy/notifbox" {
  export type InboxNotification = {
    id: string
    eventKey: string
    type: string
    title: string
    body: string
    createdAt: string
  }

  export type InboxItem = InboxNotification & { readAt: string | null }
  export type InboxPage = { items: InboxItem[]; nextCursor: string | null }

  export type InboxClient = {
    listInbox(): Promise<InboxNotification[]>
    getInboxPage(options?: { limit?: number; cursor?: string | null }): Promise<InboxPage>
    getUnreadCount(): Promise<number>
    markRead(notificationId: string): Promise<boolean>
    dismiss(notificationId: string): Promise<boolean>
    markAllRead(): Promise<number>
  }

  export function createInboxClient(options: {
    url: string | URL
    fetch?: typeof globalThis.fetch
  }): InboxClient
}

declare module "@clnsdzy/notifbox/server" {
  import type { InboxNotification, InboxPage } from "@clnsdzy/notifbox"

  export type InboxScope = { workspaceId: string; recipientId: string }
  export type InboxPageScope = InboxScope & { limit?: number; cursor?: string | null }
  export type NotificationScope = InboxScope & { notificationId: string }
  export type PublishEvent = {
    workspaceId: string
    recipientIds: string[]
    eventKey: string
    type: string
    title: string
    body?: string
  }

  export type InboxAdapter = {
    publish(event: Required<PublishEvent>): Promise<InboxNotification>
    listInbox(scope: InboxScope): Promise<InboxNotification[]>
    getInboxPage(scope: Required<InboxPageScope>): Promise<InboxPage>
    getUnreadCount(scope: InboxScope): Promise<number>
    markRead(scope: NotificationScope): Promise<boolean>
    dismiss(scope: NotificationScope): Promise<boolean>
    markAllRead(scope: InboxScope): Promise<number>
  }

  export type NotifboxServer = {
    publish(event: PublishEvent): Promise<InboxNotification>
    listInbox(scope: InboxScope): Promise<InboxNotification[]>
    getInboxPage(scope: InboxPageScope): Promise<InboxPage>
    getUnreadCount(scope: InboxScope): Promise<number>
    markRead(scope: NotificationScope): Promise<boolean>
    dismiss(scope: NotificationScope): Promise<boolean>
    markAllRead(scope: InboxScope): Promise<number>
  }

  export function createNotifboxServer(options: { adapter: InboxAdapter }): NotifboxServer
  export function createInboxHandler(options: {
    server: NotifboxServer
    resolveScope(request: Request): Promise<InboxScope | null> | InboxScope | null
  }): (request: Request) => Promise<Response>
}
declare module "@clnsdzy/notifbox/service-worker" {
  export function installNotifboxWorker(
    scope: ServiceWorkerGlobalScope,
    options?: { fallbackPath?: string; icon?: string; badge?: string },
  ): void
}

declare module "@clnsdzy/notifbox/push-server" {
  import type { InboxScope, NotificationScope } from "@clnsdzy/notifbox/server"

  type Subscription = { endpoint: string; keys: { p256dh: string; auth: string } }
  type Payload = { notifbox: 1; id: string; title: string; body: string; path: string }
  type Lease = { id: string; leaseToken: string }
  type Job = Lease & NotificationScope & { attempt: number; subscription: Subscription; payload: Payload }
  type Outcome = "sent" | "expired" | "retry" | "failed" | "skipped"
  type Sender = (subscription: Subscription, payload: Payload) => Promise<{ status: number; headers: Headers }>
  export function createPushHandler(options: {
    adapter: {
      getPushEnabled(scope: InboxScope): Promise<boolean>
      registerPush(input: InboxScope & { subscription: Subscription }): Promise<boolean>
      setPushEnabled(input: InboxScope & { enabled: boolean }): Promise<boolean>
      removePushDevice(input: InboxScope & { endpoint: string }): Promise<boolean>
    }
    resolveScope(): InboxScope
  }): (request: Request) => Promise<Response>
  export function createPushDispatcher(options: {
    adapter: {
      claimPush(): Promise<Job | null>
      isPushClaimActive(lease: Lease): Promise<boolean>
      finishPush(input: Lease & { outcome: Outcome; delaySeconds: number }): Promise<boolean>
    }
    send: Sender
    canDeliver(scope: NotificationScope): Promise<boolean>
  }): { dispatch(options: { limit: number }): Promise<Record<Outcome | "claimed" | "stale", number>> }
  export function createWebPushSender(options: {
    subject: string
    publicKey: string
    privateKey: string
    fetch?: typeof globalThis.fetch
  }): Sender
}
