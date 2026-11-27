import { Readable } from "node:stream"
import { PGlite } from "@electric-sql/pglite"
import { createNotifboxServer } from "@clnsdzy/notifbox/server"
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest"

import {
  createInboxAdapter,
  createNotificationsFetchHandler,
  initializeNotifboxSchema,
  toNotificationsFetchRequest,
} from "./notifications.js"
import type { ApiRequest } from "./http.js"

let pg: PGlite
const query = async <T>(sql: string, params: readonly unknown[] = []) =>
  (await pg.query(sql, [...params])).rows as T[]

beforeAll(async () => {
  pg = await PGlite.create()
  await pg.exec(`
    CREATE ROLE browser_client NOLOGIN;
    CREATE TABLE client_submissions (
      id UUID PRIMARY KEY, owner_user_id TEXT NOT NULL, notification_eligible BOOLEAN NOT NULL DEFAULT TRUE,
      submitted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), converted_at TIMESTAMPTZ, cleanup_started_at TIMESTAMPTZ
    );
    CREATE TABLE client_submission_files (
      submission_id UUID NOT NULL REFERENCES client_submissions(id), file_index SMALLINT NOT NULL,
      status TEXT NOT NULL, PRIMARY KEY (submission_id, file_index)
    );
  `)
  await initializeNotifboxSchema(query, "browser_client")
}, 60_000)

beforeEach(async () => {
  await pg.exec("TRUNCATE notifbox_private.recipient_notifications, notifbox_private.notifications, client_submission_files, client_submissions RESTART IDENTITY CASCADE")
})

afterAll(async () => { await pg?.close() })

describe("private Notifbox PostgreSQL adapter", () => {
  it("leaves the browser role without effective store or routine access", async () => {
    const rows = await query<{ schema: boolean; notifications: boolean; publish: boolean }>(`SELECT
      has_schema_privilege('browser_client', 'notifbox_private', 'USAGE') AS schema,
      has_table_privilege('browser_client', 'notifbox_private.notifications', 'SELECT,INSERT,UPDATE,DELETE') AS notifications,
      has_function_privilege('browser_client', 'notifbox_private.publish_notification(text,text,text,text,text,text[],uuid)', 'EXECUTE') AS publish`)
    expect(rows[0]).toEqual({ schema: false, notifications: false, publish: false })
  })

  it("preserves the original message and audience when publication is retried", async () => {
    const server = createNotifboxServer({ adapter: createInboxAdapter(query) })
    const original = await server.publish({
      workspaceId: "intake/owner", recipientIds: ["owner"], eventKey: "stable-event",
      type: "submission.ready", title: "Original", body: "original body",
    })
    const replay = await server.publish({
      workspaceId: "intake/owner", recipientIds: ["other"], eventKey: "stable-event",
      type: "changed", title: "Replacement", body: "replacement body",
    })

    expect(replay).toEqual(original)
    expect(await server.listInbox({ workspaceId: "intake/owner", recipientId: "owner" })).toEqual([original])
    expect(await server.listInbox({ workspaceId: "intake/owner", recipientId: "other" })).toEqual([])
  })

  it("isolates read and dismissal state by workspace and recipient", async () => {
    const server = createNotifboxServer({ adapter: createInboxAdapter(query) })
    const one = await server.publish({
      workspaceId: "workspace-a", recipientIds: ["owner", "other"], eventKey: "same-key",
      type: "test", title: "A",
    })
    const two = await server.publish({
      workspaceId: "workspace-b", recipientIds: ["owner"], eventKey: "same-key",
      type: "test", title: "B",
    })

    expect(await server.markRead({ workspaceId: "workspace-a", recipientId: "owner", notificationId: one.id })).toBe(true)
    expect(await server.getUnreadCount({ workspaceId: "workspace-a", recipientId: "owner" })).toBe(0)
    expect(await server.getUnreadCount({ workspaceId: "workspace-a", recipientId: "other" })).toBe(1)
    expect(await server.dismiss({ workspaceId: "workspace-a", recipientId: "owner", notificationId: two.id })).toBe(false)
    expect(await server.getUnreadCount({ workspaceId: "workspace-b", recipientId: "owner" })).toBe(1)
  })
})

describe("Notifbox Fetch handler and Node bridge", () => {
  it("serves the package GET/POST contract for the resolved owner scope", async () => {
    const server = createNotifboxServer({ adapter: createInboxAdapter(query) })
    const notification = await server.publish({
      workspaceId: "intake/owner", recipientIds: ["owner"], eventKey: "handler-event",
      type: "submission.ready", title: "New client submission",
    })
    const handler = createNotificationsFetchHandler({
      adapter: createInboxAdapter(query),
      resolveScope: () => ({ workspaceId: "intake/owner", recipientId: "owner" }),
    })

    const page = await handler(new Request("https://example.test/api/notifications?view=page&limit=10"))
    expect(page.status).toBe(200)
    await expect(page.json()).resolves.toMatchObject({ items: [{ id: notification.id }], nextCursor: null })

    const marked = await handler(new Request("https://example.test/api/notifications", {
      method: "POST", headers: { "content-type": "application/json", origin: "https://example.test" },
      body: JSON.stringify({ action: "markRead", notificationId: notification.id }),
    }))
    expect(marked.status).toBe(200)
    await expect(marked.json()).resolves.toBe(true)
  })

  it("preserves query, Origin, and both parsed and streamed JSON bodies", async () => {
    const parsed = await toNotificationsFetchRequest({
      method: "POST", url: "/api/notifications?view=page", headers: { host: "example.test", origin: "https://example.test" },
      body: { action: "markAllRead" },
    } as ApiRequest)
    expect(parsed.url).toBe("http://example.test/api/notifications?view=page")
    expect(parsed.headers.get("origin")).toBe("https://example.test")
    expect(parsed.headers.get("content-type")).toBe("application/json")
    await expect(parsed.json()).resolves.toEqual({ action: "markAllRead" })

    const streamed = Readable.from([JSON.stringify({ action: "markAllRead" })]) as ApiRequest
    Object.assign(streamed, {
      method: "POST", url: "/api/notifications", headers: {
        host: "example.test", origin: "http://example.test", "content-type": "application/json",
      },
    })
    const request = await toNotificationsFetchRequest(streamed)
    await expect(request.json()).resolves.toEqual({ action: "markAllRead" })
  })
})
