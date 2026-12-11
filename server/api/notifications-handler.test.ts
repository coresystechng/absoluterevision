import { PGlite } from "@electric-sql/pglite"
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

import { HttpError } from "./http.js"

const auth = vi.hoisted(() => ({ requireVerifiedUser: vi.fn() }))
vi.mock("./session.js", () => auth)

const database = vi.hoisted(() => {
  process.env.NEON_DATABASE_URL = "postgres://postgres:local@localhost/test"
  process.env.VITE_NEON_BROWSER_URL = "postgres://browser_client:local@localhost/test"
  process.env.DROPBOX_OWNER_USER_ID = "owner"
  return { query: vi.fn() }
})
vi.mock("@neondatabase/serverless", () => ({ neon: () => database }))

import handler from "../../api/client-submissions.js"

let pg: PGlite

function response() {
  const res = {
    body: "",
    setHeader: vi.fn(),
    status: vi.fn(),
    json: vi.fn(),
    end: vi.fn((body?: string) => { res.body = body ?? "" }),
  }
  res.status.mockReturnValue(res)
  return res
}

function notificationRequest() {
  return {
    method: "GET",
    url: "/api/notifications",
    headers: { host: "example.test", authorization: "Bearer test-token" },
    query: { subroute: "notifications" },
  }
}

beforeAll(async () => {
  pg = await PGlite.create()
  database.query.mockImplementation(async (sql: string, params: unknown[] = []) => (await pg.query(sql, params)).rows)
  await pg.exec("CREATE ROLE browser_client NOLOGIN")
}, 60_000)

beforeEach(() => {
  process.env.NEON_DATABASE_URL = "postgres://postgres:local@localhost/test"
  process.env.VITE_NEON_BROWSER_URL = "postgres://browser_client:local@localhost/test"
  process.env.DROPBOX_OWNER_USER_ID = "owner"
  auth.requireVerifiedUser.mockReset().mockResolvedValue({ id: "owner", email: "owner@example.com", name: "Owner" })
  database.query.mockClear()
})

afterAll(async () => { await pg?.close() })
afterEach(() => vi.unstubAllEnvs())

describe("deployed /api/notifications alias", () => {
  it("denies missing owner configuration before authentication or database access", async () => {
    delete process.env.DROPBOX_OWNER_USER_ID
    const res = response()
    await handler(notificationRequest() as never, res as never)
    expect(res.status).toHaveBeenCalledWith(503)
    expect(auth.requireVerifiedUser).not.toHaveBeenCalled()
    expect(database.query).not.toHaveBeenCalled()
  })

  it("denies signed-out callers before database access", async () => {
    auth.requireVerifiedUser.mockRejectedValue(new HttpError(401, "Sign in to continue."))
    const res = response()
    await handler(notificationRequest() as never, res as never)
    expect(res.status).toHaveBeenCalledWith(401)
    expect(database.query).not.toHaveBeenCalled()
  })

  it("denies authenticated non-owners before database access", async () => {
    auth.requireVerifiedUser.mockResolvedValue({ id: "other", email: "other@example.com", name: "Other" })
    const res = response()
    await handler(notificationRequest() as never, res as never)
    expect(res.status).toHaveBeenCalledWith(403)
    expect(database.query).not.toHaveBeenCalled()
  })

  it("allows push enrollment only for the verified owner on the configured preview origin", async () => {
    const publicKey = Buffer.concat([Buffer.from([4]), Buffer.alloc(64)]).toString("base64url")
    const authKey = Buffer.alloc(16).toString("base64url")
    vi.stubEnv("VERCEL_ENV", "preview")
    vi.stubEnv("VERCEL_BRANCH_URL", "example.test")
    vi.stubEnv("WEB_PUSH_ORIGIN", "https://example.test")
    vi.stubEnv("WEB_PUSH_VAPID_PUBLIC_KEY", publicKey)
    vi.stubEnv("WEB_PUSH_VAPID_PRIVATE_KEY", Buffer.alloc(32, 1).toString("base64url"))
    vi.stubEnv("WEB_PUSH_VAPID_SUBJECT", "mailto:hello@example.test")
    const request = notificationRequest()
    const headers = { ...request.headers, "x-forwarded-proto": "https", origin: "https://example.test" }
    const configRequest = { ...request, headers, query: { ...request.query, view: "push-config" } }
    const config = response()
    await handler(configRequest as never, config as never)
    expect(config.json).toHaveBeenCalledWith({ enabled: true, publicKey })
    const subscription = { endpoint: "https://fcm.googleapis.com/fcm/send/one", keys: { p256dh: publicKey, auth: authKey } }
    const pushRequest = {
      ...request, headers, method: "POST", query: { ...request.query, view: "push-subscription" },
      body: { action: "subscribe", subscription },
    }
    auth.requireVerifiedUser.mockResolvedValueOnce({ id: "teammate" })
    const denied = response()
    await handler(pushRequest as never, denied as never)
    expect(denied.status).toHaveBeenCalledWith(403)
    const enrolled = response()
    await handler(pushRequest as never, enrolled as never)
    expect(enrolled.json).toHaveBeenCalledWith(true)
    const invalidEndpoint = response()
    await handler({ ...pushRequest, body: { action: "subscribe", subscription: {
      ...subscription, endpoint: "https://fcm.googleapis.com.attacker.example/send/one",
    } } } as never, invalidEndpoint as never)
    expect(invalidEndpoint.status).toHaveBeenCalledWith(400)

    vi.stubEnv("VERCEL_BRANCH_URL", "other.example.test")
    const otherPreview = response()
    await handler(configRequest as never, otherPreview as never)
    expect(otherPreview.json).toHaveBeenCalledWith({ enabled: false })
    const removed = response()
    await handler({ ...pushRequest, body: { action: "unsubscribe", endpoint: subscription.endpoint } } as never, removed as never)
    expect(removed.json).toHaveBeenCalledWith(true)
    expect((await pg.query("SELECT id FROM notifbox_private.push_devices")).rows).toEqual([])
  })

  it("serves the owner inbox through the existing function with private no-store headers", async () => {
    const res = response()
    await handler(notificationRequest() as never, res as never)
    expect(res.status).toHaveBeenCalledWith(200)
    expect(JSON.parse(res.body)).toEqual([])
    expect(res.setHeader).toHaveBeenCalledWith("cache-control", "private, no-store")
    expect(res.setHeader).toHaveBeenCalledWith("content-type", "application/json; charset=utf-8")
  })
})
