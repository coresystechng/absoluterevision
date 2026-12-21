import { describe, expect, it } from "vitest"
import { getDeadlinePresentation, getPriorityPresentation, getProgressPresentation, getStatusPresentation } from "@/lib/assignment-presentation"
import { getAssignmentWorkflow } from "@/lib/assignment-workflows"

describe("assignment presentation", () => {
  it("maps priorities and statuses to semantic tones", () => {
    expect(getPriorityPresentation("high")).toEqual({ label: "High", tone: "danger" })
    expect(getPriorityPresentation("medium").tone).toBe("warning")
    expect(getPriorityPresentation("low").tone).toBe("neutral")
    expect(getStatusPresentation("not-started").tone).toBe("neutral")
    expect(getStatusPresentation("ongoing").tone).toBe("warning")
    expect(getStatusPresentation("completed").tone).toBe("success")
  })

  it("retains category progress percentages and terminal overrides", () => {
    expect(getAssignmentWorkflow("Assignment").map(({ progress }) => progress)).toEqual([5, 15, 40, 60, 70, 80, 85, 90, 95])
    expect(getProgressPresentation("not-started", "final-review", "Assignment").progress).toBe(0)
    expect(getProgressPresentation("completed", "drafting", "Assignment")).toMatchObject({ progress: 100, tone: "success" })
    expect(getProgressPresentation("ongoing", "concept-development", "Design")).toMatchObject({ label: "Concept Development", progress: 15, tone: "warning" })
    expect(getProgressPresentation("ongoing", "main-design", "Design")).toMatchObject({ progress: 55, tone: "info" })
    expect(getProgressPresentation("ongoing", "final-review", "Assignment")).toMatchObject({ progress: 95, tone: "near-complete" })
  })

  it("classifies deadline urgency with completed and missing fallbacks", () => {
    const now = new Date("2026-08-08T12:00:00")
    expect(getDeadlinePresentation({ status: "completed", dueDate: "2020-01-01", now })).toMatchObject({ label: "Submitted", tone: "success" })
    expect(getDeadlinePresentation({ status: "ongoing", dueDate: null, now })).toMatchObject({ urgency: "none", tone: "neutral" })
    expect(getDeadlinePresentation({ status: "ongoing", dueDate: "2026-08-07", now }).urgency).toBe("overdue")
    expect(getDeadlinePresentation({ status: "ongoing", dueDate: "2026-08-10", now }).urgency).toBe("due-soon")
    expect(getDeadlinePresentation({ status: "ongoing", dueDate: "2026-08-20", now }).urgency).toBe("normal")
  })
})
