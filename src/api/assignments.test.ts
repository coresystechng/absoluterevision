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
  assignmentRequest.mockReset().mockImplementation(async (url, init) => {
    const body = JSON.parse(String(init.body ?? "{}"))
    if (String(url).includes("assignment-read")) {
      if (body.action === "list") return Response.json({ assignments: [assignmentRow()] })
      if (body.action === "get") return Response.json({ assignment: assignmentRow() })
      if (body.action === "activities") return Response.json({ activities: [] })
    }
    return Response.json({ id: 42 })
  })
  vi.stubGlobal("fetch", assignmentRequest)
})

afterEach(() => vi.unstubAllGlobals())

describe("assignment access control", () => {
  it("loads assignments through the authenticated read route", async () => {
    const assignments = await getAll("member-user", 7)
    expect(assignmentRequest.mock.calls[0]?.[0]).toBe("/api/notifications?view=assignment-read")
    expect(JSON.parse(String(assignmentRequest.mock.calls[0]?.[1].body))).toEqual({ action: "list", teamId: 7 })
    expect(assignments).toHaveLength(1)
    expect(assignments[0].trackingCode).toBe("AR-7A91F2-88C4D0-1B6E35-902AF8")
  })

  it("returns a team assignment that belongs to a different assignee", async () => {
    assignmentRequest.mockImplementationOnce(async () => Response.json({
      assignment: assignmentRow({ current_user_role: "member", assignee_user_id: "someone-else" }),
    }))
    const assignment = await getById("member-user", 42)
    expect(assignment?.assigneeUserId).toBe("someone-else")
    expect(assignment?.currentUserRole).toBe("member")
  })

  it("preserves a saved calendar date when the driver parses it at local midnight", async () => {
    assignmentRequest.mockImplementationOnce(async () => Response.json({
      assignment: assignmentRow({ due_date: new Date(2026, 11, 15), due_time: "12:17:00" }),
    }))
    await expect(getById("admin-user", 42)).resolves.toMatchObject({
      dueDate: "2026-12-15",
      dueTime: "12:17",
    })
  })

  it("blocks a non-admin status update before issuing UPDATE", async () => {
    dbMocks.query.mockResolvedValueOnce([])
    await expect(updateStatus("member-user", 42, "completed")).resolves.toBeNull()
    expect(dbMocks.query).toHaveBeenCalledTimes(1)
    expect(assignmentRequest.mock.calls.some(([url]) => String(url).includes("assignment-update"))).toBe(false)
  })

  it("lets an assigned member update progress through the narrow mutation", async () => {
    assignmentRequest.mockImplementation(async (url, init) => {
      const body = JSON.parse(String(init.body ?? "{}"))
      if (String(url).includes("assignment-read") && body.action === "get") {
        return Response.json({ assignment: assignmentRow({ current_user_role: "member", assignee_user_id: "member-user" }) })
      }
      return Response.json({ id: 42 })
    })
    await updateProgressStage("member-user", 42, "grammar-check", "Member")
    const write = assignmentRequest.mock.calls.find(([url]) => String(url).includes("assignment-update"))
    expect(JSON.parse(String(write?.[1].body))).toMatchObject({
      id: 42,
      mode: "assignee-progress",
      values: { progressStage: "grammar-check" },
    })
  })

  it("maps an admin completed status update to 100% without forcing the final stage", async () => {
    const listener = vi.fn()
    window.addEventListener(notificationsChangedEvent, listener, { once: true })
    dbMocks.query.mockResolvedValueOnce([assignmentRow()])
    assignmentRequest.mockImplementation(async (url) => {
      if (String(url).includes("assignment-read")) {
        return Response.json({ assignment: assignmentRow({ status: "completed", progress_stage: "content-refinement", progress: 100 }) })
      }
      return Response.json({ id: 42 })
    })
    const assignment = await updateStatus("admin-user", 42, "completed", "Admin")
    const write = assignmentRequest.mock.calls.find(([url]) => String(url).includes("assignment-update"))
    expect(JSON.parse(String(write?.[1].body))).toMatchObject({ id: 42, mode: "status", values: { status: "completed", progressStage: "content-refinement", progress: 100 } })
    expect(listener).toHaveBeenCalledOnce()
    expect(assignment).toMatchObject({ status: "completed", progressStage: "content-refinement", progress: 100 })
  })

  it("refreshes the inbox after an assignment detail edit", async () => {
    const listener = vi.fn()
    window.addEventListener(notificationsChangedEvent, listener, { once: true })
    dbMocks.query
      .mockResolvedValueOnce([assignmentRow()])
      .mockResolvedValueOnce([{ id: 1 }])
      .mockResolvedValueOnce([{ id: 2 }])
      .mockResolvedValueOnce([])
    assignmentRequest.mockImplementation(async (url) => {
      if (String(url).includes("assignment-read")) return Response.json({ assignment: assignmentRow({ title: "Revised research summary" }) })
      return Response.json({ id: 42 })
    })
    await expect(update("admin-user", 42, {
      title: "Revised research summary",
      category: "Assignment",
      status: "ongoing",
      progressStage: "content-refinement",
    })).resolves.toMatchObject({ title: "Revised research summary" })
    expect(listener).toHaveBeenCalledOnce()
  })

  it("uses the Design workflow when an admin updates progress", async () => {
    assignmentRequest.mockImplementation(async (url, init) => {
      const body = JSON.parse(String(init.body ?? "{}")) as { action?: string }
      if (String(url).includes("assignment-read") && body.action === "get") {
        return Response.json({ assignment: assignmentRow({ category: "Design", progress_stage: "draft-design", progress: 30, current_user_role: "admin" }) })
      }
      return Response.json({ id: 42 })
    })
    const assignment = await updateProgressStage("admin-user", 42, "main-design", "Admin")
    const write = assignmentRequest.mock.calls.find(([url]) => String(url).includes("assignment-update"))
    expect(JSON.parse(String(write?.[1].body))).toMatchObject({ id: 42, mode: "progress", values: { status: "ongoing", progressStage: "main-design", progress: 55 } })
    expect(assignment).toMatchObject({ category: "Design" })
  })

  it("does not reload or log activity when the authenticated server declines a stale write", async () => {
    dbMocks.query.mockResolvedValueOnce([assignmentRow()])
    assignmentRequest.mockImplementation(async (url) => {
      if (String(url).includes("assignment-update")) return Response.json({ id: null })
      return Response.json({ assignment: assignmentRow() })
    })
    await expect(updateStatus("admin-user", 42, "completed")).resolves.toBeNull()
  })

  it("creates the assignment through the authenticated route and records its activity", async () => {
    dbMocks.query
      .mockResolvedValueOnce([{ id: 1 }])
      .mockResolvedValueOnce([{ id: 2 }])
      .mockResolvedValueOnce([])
    await expect(create("admin-user", {
      title: " Research summary ", teamId: 7, assigneeUserId: "assigned-user",
    }, "Admin")).resolves.toMatchObject({ id: 42 })
    expect(assignmentRequest.mock.calls.some(([url]) => String(url).includes("assignment-update"))).toBe(true)
    expect(dbMocks.query.mock.lastCall?.[0]).toContain("INSERT INTO assignment_activities")
  })

  it("deletes a single assignment through the authenticated route", async () => {
    dbMocks.query.mockResolvedValueOnce([assignmentRow()])
    await remove("admin-user", 42)
    expect(assignmentRequest.mock.calls.some(([url, init]) => String(url).includes("assignment-update") && JSON.parse(String(init.body)).mode === "delete")).toBe(true)
  })

  it.each([7, undefined])("deletes assignments through the authenticated route for team %s", async (teamId) => {
    dbMocks.query.mockResolvedValueOnce([{ id: 1 }])
    await removeAll("admin-user", teamId)
    expect(assignmentRequest.mock.calls.some(([url]) => String(url).includes("assignment-update"))).toBe(true)
  })
})
