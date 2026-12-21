// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const dbMocks = vi.hoisted(() => ({
  initDb: vi.fn(),
  query: vi.fn(),
}))

vi.mock("@/lib/db", () => dbMocks)
vi.mock("@/lib/auth", () => ({
  getNeonAuthClient: () => ({ getSession: async () => ({ data: { session: { token: "test-token" } } }) }),
}))
vi.mock("@/api/notification-push", () => ({ requestNotificationPushFlush: vi.fn() }))

import { notificationsChangedEvent } from "@/api/notifications"
import {
  create,
  getAll,
  getById,
  remove,
  removeAll,
  update,
  updateProgressStage,
  updateStatus,
} from "@/api/assignments"

const assignmentRequest = vi.fn<(url: string, init: RequestInit) => Promise<Response>>()

function expectWrite(body: object) {
  expect(assignmentRequest).toHaveBeenCalledTimes(1)
  const [url, init] = assignmentRequest.mock.calls[0]
  expect(url).toBe("/api/notifications?view=assignment-update")
  expect(init.method).toBe("POST")
  expect(new Headers(init.headers).get("Authorization")).toBe("Bearer test-token")
  expect(JSON.parse(String(init.body))).toMatchObject(body)
  expect(dbMocks.query.mock.calls.some(([sql]) => /^\s*(?:UPDATE assignments|INSERT INTO assignments|DELETE FROM assignments)/.test(sql))).toBe(false)
}

function assignmentRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 42,
    tracking_code: "AR-7A91F2-88C4D0-1B6E35-902AF8",
    user_id: "admin-user",
    team_id: 7,
    team_name: "Revision Team",
    current_user_role: "admin",
    assignee_user_id: "assigned-user",
    assignee_email: "assigned@example.com",
    assignee_display_name: "Assigned Writer",
    title: "Research summary",
    category: "Assignment",
    priority: "medium",
    status: "ongoing",
    progress_stage: "content-refinement",
    due_date: null,
    due_time: null,
    progress: 60,
    notes: null,
    created_at: "2026-07-01T10:00:00.000Z",
    updated_at: "2026-07-01T10:00:00.000Z",
    ...overrides,
  }
}

beforeEach(() => {
  dbMocks.initDb.mockReset()
  dbMocks.initDb.mockResolvedValue(undefined)
  dbMocks.query.mockReset()
  assignmentRequest.mockReset().mockImplementation(async () => Response.json({ id: 42 }))
  vi.stubGlobal("fetch", assignmentRequest)
})

afterEach(() => vi.unstubAllGlobals())

describe("assignment access control", () => {
  it("loads assignments through team membership without an assignee filter", async () => {
    dbMocks.query.mockResolvedValueOnce([assignmentRow()])

    const assignments = await getAll("member-user", 7)

    const [sql, params] = dbMocks.query.mock.calls[0]
    expect(sql).toContain("tm.user_id = $1")
    expect(sql).not.toMatch(/WHERE[\s\S]*a\.assignee_user_id\s*=/)
    expect(params).toEqual(["member-user", 7])
    expect(assignments).toHaveLength(1)
    expect(assignments[0].trackingCode).toBe("AR-7A91F2-88C4D0-1B6E35-902AF8")
  })

  it("returns a team assignment that belongs to a different assignee", async () => {
    dbMocks.query.mockResolvedValueOnce([
      assignmentRow({ current_user_role: "member", assignee_user_id: "someone-else" }),
    ])

    const assignment = await getById("member-user", 42)

    expect(assignment?.assigneeUserId).toBe("someone-else")
    expect(assignment?.currentUserRole).toBe("member")
  })

  it("preserves a saved calendar date when the driver parses it at local midnight", async () => {
    dbMocks.query.mockResolvedValueOnce([
      assignmentRow({ due_date: new Date(2026, 11, 15), due_time: "12:17:00" }),
    ])

    await expect(getById("admin-user", 42)).resolves.toMatchObject({
      dueDate: "2026-12-15",
      dueTime: "12:17",
    })
  })

  it("blocks a non-admin status update before issuing UPDATE", async () => {
    dbMocks.query.mockResolvedValueOnce([])

    await expect(updateStatus("member-user", 42, "completed")).resolves.toBeNull()
    expect(dbMocks.query).toHaveBeenCalledTimes(1)
    expect(assignmentRequest).not.toHaveBeenCalled()
  })

  it("blocks a non-admin progress update before issuing UPDATE", async () => {
    dbMocks.query.mockResolvedValueOnce([])

    await expect(
      updateProgressStage("member-user", 42, "grammar-check"),
    ).resolves.toBeNull()
    expect(dbMocks.query).toHaveBeenCalledTimes(1)
    expect(assignmentRequest).not.toHaveBeenCalled()
  })

  it("maps an admin completed status update to 100% without forcing the final stage", async () => {
    const listener = vi.fn()
    window.addEventListener(notificationsChangedEvent, listener, { once: true })
    dbMocks.query
      .mockResolvedValueOnce([assignmentRow()])
      .mockResolvedValueOnce([
        assignmentRow({ status: "completed", progress_stage: "content-refinement", progress: 100 }),
      ])
      .mockResolvedValueOnce([])

    const assignment = await updateStatus("admin-user", 42, "completed", "Admin")

    expectWrite({ id: 42, mode: "status", values: { status: "completed", progressStage: "content-refinement", progress: 100 } })
    expect(listener).toHaveBeenCalledOnce()
    expect(assignment).toMatchObject({
      status: "completed",
      progressStage: "content-refinement",
      progress: 100,
    })
  })

  it("refreshes the inbox after an assignment detail edit", async () => {
    const listener = vi.fn()
    window.addEventListener(notificationsChangedEvent, listener, { once: true })
    dbMocks.query
      .mockResolvedValueOnce([assignmentRow()])
      .mockResolvedValueOnce([{ id: 1 }])
      .mockResolvedValueOnce([{ id: 2 }])
      .mockResolvedValueOnce([assignmentRow({ title: "Revised research summary" })])
      .mockResolvedValueOnce([])

    await expect(update("admin-user", 42, {
      title: "Revised research summary",
      category: "Assignment",
      status: "ongoing",
      progressStage: "content-refinement",
    })).resolves.toMatchObject({ title: "Revised research summary" })
    expectWrite({ id: 42, mode: "edit", values: { title: "Revised research summary", teamId: 7, assigneeUserId: "assigned-user" } })
    expect(listener).toHaveBeenCalledOnce()
  })

  it("uses the Design workflow when an admin updates progress", async () => {
    const listener = vi.fn()
    window.addEventListener(notificationsChangedEvent, listener, { once: true })
    dbMocks.query
      .mockResolvedValueOnce([assignmentRow({ category: "Design", progress_stage: "draft-design", progress: 30 })])
      .mockResolvedValueOnce([
        assignmentRow({ category: "Design", progress_stage: "main-design", progress: 55 }),
      ])
      .mockResolvedValueOnce([])

    const assignment = await updateProgressStage("admin-user", 42, "main-design", "Admin")

    expectWrite({ id: 42, mode: "progress", values: { status: "ongoing", progressStage: "main-design", progress: 55 } })
    expect(listener).toHaveBeenCalledOnce()
    expect(assignment).toMatchObject({
      category: "Design",
      status: "ongoing",
      progressStage: "main-design",
      progress: 55,
    })
  })

  it("does not reload or log activity when the authenticated server declines a stale write", async () => {
    dbMocks.query.mockResolvedValueOnce([assignmentRow()])
    assignmentRequest.mockImplementationOnce(async () => Response.json({ id: null }))
    await expect(updateStatus("admin-user", 42, "completed")).resolves.toBeNull()
    expect(dbMocks.query).toHaveBeenCalledTimes(1)
  })

  it("creates the assignment through the authenticated route and records its activity", async () => {
    dbMocks.query
      .mockResolvedValueOnce([{ id: 1 }])
      .mockResolvedValueOnce([{ id: 2 }])
      .mockResolvedValueOnce([assignmentRow()])
      .mockResolvedValueOnce([])

    await expect(create("admin-user", {
      title: " Research summary ", teamId: 7, assigneeUserId: "assigned-user",
    }, "Admin")).resolves.toMatchObject({ id: 42 })
    expectWrite({ mode: "create", values: { title: "Research summary", teamId: 7, assigneeUserId: "assigned-user" } })
    expect(dbMocks.query.mock.lastCall?.[0]).toContain("INSERT INTO assignment_activities")
  })

  it("deletes a single assignment through the authenticated route", async () => {
    dbMocks.query.mockResolvedValueOnce([assignmentRow()])
    await remove("admin-user", 42)
    expectWrite({ mode: "delete", id: 42 })
  })

  it.each([7, undefined])("deletes assignments through the authenticated route for team %s", async (teamId) => {
    dbMocks.query.mockResolvedValueOnce([{ id: 1 }])
    assignmentRequest.mockImplementationOnce(async () => Response.json({ id: null }))
    await removeAll("admin-user", teamId)
    expectWrite(teamId ? { mode: "delete-all", teamId } : { mode: "delete-all" })
  })
})
