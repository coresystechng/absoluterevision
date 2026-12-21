import { describe, expect, it } from "vitest"

import {
  assignmentCapabilities,
  canDeleteFile,
  canUpdateProgress,
  canUploadFileCategory,
  canViewAssignmentActivity,
  canViewSensitiveAssignmentDetails,
} from "@/lib/permissions"

const member = {
  userId: "member",
  role: "member" as const,
  isOwner: false,
  assigneeUserId: "member",
  status: "ongoing" as const,
  reviewState: null,
}

describe("assignment permissions", () => {
  it("lets the current assignee update progress without granting status control", () => {
    expect(canUpdateProgress(member)).toBe(true)
    expect(assignmentCapabilities(member).canChangeStatus).toBe(false)
    expect(assignmentCapabilities(member).canEditAssignment).toBe(false)
  })

  it("hides activity and sensitive details from unassigned members", () => {
    const other = { ...member, assigneeUserId: "someone-else" }
    expect(canViewAssignmentActivity(other)).toBe(false)
    expect(canViewSensitiveAssignmentDetails(other)).toBe(false)
    expect(canUpdateProgress(other)).toBe(false)
  })

  it("locks completed assignments against member progress and file changes", () => {
    const completed = { ...member, status: "completed" as const }
    expect(canUpdateProgress(completed)).toBe(false)
    expect(canUploadFileCategory(completed, "draft")).toBe(false)
    expect(canDeleteFile(completed, { userId: "member", category: "draft" })).toBe(false)
  })

  it("prevents members from deleting client documents or another user's files", () => {
    expect(canDeleteFile(member, { userId: "member", category: "brief" })).toBe(false)
    expect(canDeleteFile(member, { userId: "admin", category: "draft" })).toBe(false)
    expect(canUploadFileCategory(member, "brief")).toBe(false)
    expect(canUploadFileCategory(member, "draft")).toBe(true)
  })
})
