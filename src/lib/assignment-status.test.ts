import { describe, expect, it } from "vitest"

import {
  getAssignmentProgress,
  getAssignmentProgressIndicatorClassName,
  getAssignmentProgressLabel,
  getAssignmentProgressTextClassName,
  getAssignmentProgressStages,
  normalizeAssignmentProgressStage,
  normalizeAssignmentStatus,
} from "@/lib/assignment-status"
import { assignmentTypeValues, mapLegacyWorkflowStage } from "@/lib/assignment-workflows"

describe("assignment status helpers", () => {
  it.each([
    ["in-progress", "ongoing"],
    ["ai-plagiarism-check", "ongoing"],
    ["done", "completed"],
    ["unexpected", "not-started"],
  ] as const)("normalizes legacy status %s", (legacy, expected) => {
    expect(normalizeAssignmentStatus(legacy)).toBe(expected)
  })

  it.each([
    ["ai-plagiarism-check", "plagiarism-check"],
    ["review", "final-review"],
    ["ai-draft", "drafting"],
    ["humaned", "content-refinement"],
    ["text-format", "formatting"],
  ] as const)("maps unambiguous Assignment legacy stage %s", (legacy, expected) => {
    expect(normalizeAssignmentProgressStage(legacy, "Assignment")).toBe(expected)
  })

  it("keeps ambiguous Dissertation and Design records on their recorded stage", () => {
    expect(normalizeAssignmentProgressStage("ai-draft", "Dissertation")).toBe("ai-draft")
    expect(normalizeAssignmentProgressStage("feedback", "Design")).toBe("feedback")
    expect(mapLegacyWorkflowStage("Design", "concept")).toBe("concept-development")
    expect(mapLegacyWorkflowStage("Copywriting", "plagiarism-check")).toBeNull()
  })

  it("forces terminal status percentages", () => {
    expect(getAssignmentProgress("not-started", "final-review", "Assignment")).toBe(0)
    expect(getAssignmentProgress("completed", "concept-development", "Design")).toBe(100)
  })

  it.each(assignmentTypeValues)("keeps every %s stage label and percentage stable", (type) => {
    for (const { value, label, progress } of getAssignmentProgressStages(type)) {
      expect(getAssignmentProgressLabel(value, type)).toBe(label)
      expect(getAssignmentProgress("ongoing", value, type)).toBe(progress)
    }
  })

  it("exposes the five category workflows", () => {
    expect(getAssignmentProgressStages("Assignment").map(({ progress }) => progress)).toEqual([5, 15, 40, 60, 70, 80, 85, 90, 95])
    expect(getAssignmentProgressStages("Dissertation")).toHaveLength(14)
    expect(getAssignmentProgressStages("Design").map(({ label }) => label)).toEqual([
      "Brief Analysis", "Concept Development", "Draft Design", "Main Design", "Refinement", "Revisions", "Final Artwork", "Export & Quality Check",
    ])
    expect(getAssignmentProgressStages("Copywriting").map(({ label }) => label)).toContain("Tone & Brand Review")
    expect(getAssignmentProgressStages("Presentation").some(({ value, optional }) => value === "speaker-notes" && optional)).toBe(true)
  })

  it("gives every active progress stage a static semantic indicator", () => {
    const indicatorColors = getAssignmentProgressStages("Assignment").map(({ value }) =>
      getAssignmentProgressIndicatorClassName("ongoing", value, "Assignment"),
    )

    expect(indicatorColors.every((className) => className.endsWith("-foreground"))).toBe(true)
  })

  it("uses status colors for assignments outside the active workflow", () => {
    expect(getAssignmentProgressIndicatorClassName("not-started", "final-review", "Assignment")).toContain("neutral")
    expect(getAssignmentProgressIndicatorClassName("completed", "concept-development", "Design")).toContain("success")
    expect(getAssignmentProgressTextClassName("not-started", "final-review", "Design")).toContain("neutral")
    expect(getAssignmentProgressTextClassName("completed", "drafting", "Assignment")).toContain("success")
  })

  it.each(getAssignmentProgressStages("Assignment"))(
    "uses the $label progress tone for active assignment text",
    ({ value, tone }) => {
      expect(getAssignmentProgressTextClassName("ongoing", value, "Assignment")).toContain(tone)
    },
  )
})
