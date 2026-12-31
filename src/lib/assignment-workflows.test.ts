import { describe, expect, it } from "vitest"

import {
  assignmentTypeValues,
  assignmentWorkflows,
  getAssignmentWorkflow,
  getProgressTone,
  calculateAssignmentProgress,
  getNextWorkflowStage,
  isAssignmentType,
  isWorkflowStageForType,
  listLegacyMigrationPlan,
  resolveAssignmentProgress,
} from "@/lib/assignment-workflows"

describe("shared assignment workflows", () => {
  it("defines independent stages and percentages for every assignment type", () => {
    expect(getAssignmentWorkflow("Assignment").map((stage) => [stage.label, stage.progress, stage.publicLabel])).toEqual([
      ["Brief Analysis", 5, "Reviewing requirements"],
      ["Research", 15, "Research and preparation"],
      ["Drafting", 40, "Content development"],
      ["Content Refinement", 60, "Content refinement"],
      ["Referencing", 70, "Citation review"],
      ["Grammar Check", 80, "Language review"],
      ["Plagiarism Check", 85, "Originality review"],
      ["Formatting", 90, "Document formatting"],
      ["Final Review", 95, "Final quality check"],
    ])
    expect(getAssignmentWorkflow("Dissertation").map((stage) => stage.progress)).toEqual([5, 10, 15, 30, 40, 50, 65, 75, 80, 85, 90, 93, 95, 98])
    expect(getAssignmentWorkflow("Design").some((stage) => stage.value === "feedback")).toBe(false)
    expect(getAssignmentWorkflow("Copywriting").map((stage) => stage.label)).toEqual([
      "Brief Analysis", "Audience Research", "Content Outline", "First Draft", "Copy Refinement", "Tone & Brand Review", "Proofreading", "Final Review",
    ])
    expect(getAssignmentWorkflow("Presentation").map((stage) => stage.progress)).toEqual([5, 15, 25, 45, 65, 75, 85, 90, 95])
    expect(getAssignmentWorkflow("Website").map(({ value, label, progress }) => [value, label, progress])).toEqual([
      ["requirements-review", "Requirements Review", 10],
      ["preparation", "Preparation", 25],
      ["implementation", "Implementation", 50],
      ["testing-qa", "Testing & QA", 75],
      ["refinement", "Refinement", 85],
      ["final-review", "Final Review", 95],
    ])
    for (const type of assignmentTypeValues) {
      const values = assignmentWorkflows[type].map((stage) => stage.value)
      expect(new Set(values).size).toBe(values.length)
      expect(assignmentWorkflows[type].every((stage) => stage.description.length > 20)).toBe(true)
    }
  })

  it("resolves Website progress and preserves status boundaries", () => {
    expect(isAssignmentType("Website")).toBe(true)
    expect(isWorkflowStageForType("Website", "implementation")).toBe(true)
    expect(isWorkflowStageForType("Website", "drafting")).toBe(false)
    expect(getNextWorkflowStage("Website", "implementation")).toMatchObject({ value: "testing-qa", progress: 75 })
    expect(calculateAssignmentProgress("not-started", "Website", "requirements-review")).toBe(0)
    expect(calculateAssignmentProgress("ongoing", "Website", "final-review")).toBe(95)
    expect(calculateAssignmentProgress("completed", "Website", "final-review")).toBe(100)
    expect(resolveAssignmentProgress({ type: "Website", status: "ongoing", stage: "testing-qa" })).toMatchObject({ position: 4, total: 6, progress: 75, next: { value: "refinement" } })
  })

  it("activates from not-started, never auto-completes final review, and reports stage position", () => {
    expect(resolveAssignmentProgress({ type: "Assignment", status: "not-started", stage: "brief-analysis" })).toMatchObject({
      progress: 0, position: null, label: "Not started",
    })
    expect(resolveAssignmentProgress({ type: "Assignment", status: "ongoing", stage: "final-review" })).toMatchObject({
      progress: 95, position: 9, total: 9,
    })
    expect(resolveAssignmentProgress({ type: "Dissertation", status: "ongoing", stage: "literature-review" }).next).toMatchObject({
      label: "Methodology", progress: 40,
    })
  })

  it("rejects incompatible category-stage combinations and retains ambiguous records", () => {
    expect(isWorkflowStageForType("Design", "drafting")).toBe(false)
    expect(isWorkflowStageForType("Assignment", "drafting")).toBe(true)
    expect(listLegacyMigrationPlan("Assignment", "ai-draft")).toEqual({ kind: "mapped", nextStage: "drafting" })
    expect(listLegacyMigrationPlan("Dissertation", "humaned")).toEqual({ kind: "ambiguous", nextStage: "humaned" })
    expect(resolveAssignmentProgress({ type: "Dissertation", status: "ongoing", stage: "humaned", recordedProgress: 30 })).toMatchObject({
      progress: 30, legacy: true, publicLabel: "Work in progress",
    })
  })

  it("maps progress percentages onto the required colour bands", () => {
    expect(getProgressTone(0)).toBe("neutral")
    expect(getProgressTone(15)).toBe("warning")
    expect(getProgressTone(40)).toBe("info")
    expect(getProgressTone(70)).toBe("purple")
    expect(getProgressTone(90)).toBe("near-complete")
    expect(getProgressTone(100)).toBe("success")
  })
})
