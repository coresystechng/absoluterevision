import { render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import { AssignmentWorkflowPanel } from "@/components/assignment-detail/AssignmentWorkflowPanel"
import type { Assignment } from "@/types"

const assignment: Assignment = {
  id: 42, trackingCode: "code", userId: "u", teamId: 1, teamName: "Team", currentUserRole: "admin",
  assigneeUserId: "u", assigneeName: "User", assigneeEmail: "u@example.com", title: "Research brief",
  category: "Dissertation", priority: "high", status: "ongoing", progressStage: "literature-review",
  dueDate: null, dueTime: null, progress: 30, notes: null, createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z",
}

describe("AssignmentWorkflowPanel", () => {
  it("shows category stage position, next stage, and percentage", () => {
    render(<AssignmentWorkflowPanel assignment={assignment} canManage canUpdateProgress saving={false} error={false} onStatus={vi.fn()} onProgress={vi.fn()} />)
    expect(screen.getByText("Literature Review")).toBeVisible()
    expect(screen.getByText("30%")).toBeVisible()
    expect(screen.getByText(/Stage 4 of 14/)).toBeVisible()
    expect(screen.getByText(/Next: Methodology \(40%\)/)).toBeVisible()
    expect(screen.getByRole("progressbar", { name: "Assignment progress" })).toHaveAttribute("aria-valuetext", "Literature Review, 30%")
  })

  it("locks progress controls on completed assignments", () => {
    render(<AssignmentWorkflowPanel assignment={{ ...assignment, status: "completed", progress: 100 }} canManage canUpdateProgress={false} saving={false} error={false} onStatus={vi.fn()} onProgress={vi.fn()} />)
    expect(screen.getByRole("combobox", { name: "Progress" })).toBeDisabled()
    expect(screen.getByText("100%")).toBeVisible()
  })
})
