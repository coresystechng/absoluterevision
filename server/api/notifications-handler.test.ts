import { PGlite } from "@electric-sql/pglite"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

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

  it("serves the owner inbox through the existing function with private no-store headers", async () => {
    const res = response()
    await handler(notificationRequest() as never, res as never)
    expect(res.status).toHaveBeenCalledWith(200)
    expect(JSON.parse(res.body)).toEqual([])
    expect(res.setHeader).toHaveBeenCalledWith("cache-control", "private, no-store")
    expect(res.setHeader).toHaveBeenCalledWith("content-type", "application/json; charset=utf-8")
  })
})
