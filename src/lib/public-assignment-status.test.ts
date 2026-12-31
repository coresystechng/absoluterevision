import { describe, expect, it } from "vitest"
import { formatPublicDueDate, getPublicMilestones, getPublicProgress, getPublicProgressStages, getPublicStageDetails, getPublicStatusLabel, normalizeTrackingAccessCode, normalizeTrackingCode, normalizeTrackingReference, splitTrackingCode } from "./public-assignment-status"

describe("public tracking helpers", () => {
  it("validates pasted codes and labels every public status", () => {
    expect(normalizeTrackingCode(" ar-7a91f2-88c4d0-1b6e35-902af8 ")).toBe("AR-7A91F2-88C4D0-1B6E35-902AF8")
    expect(normalizeTrackingCode("7")).toBeNull()
    expect(normalizeTrackingReference(" ar-902af8 ")).toBe("AR-902AF8")
    expect(normalizeTrackingAccessCode(" 7a91f2-88c4d0-1b6e35 ")).toBe("7A91F2-88C4D0-1B6E35")
    expect(splitTrackingCode("AR-7A91F2-88C4D0-1B6E35-902AF8")).toEqual({ reference: "AR-902AF8", accessCode: "7A91F2-88C4D0-1B6E35" })
    expect(getPublicStatusLabel("not-started")).toBe("Received")
    expect(getPublicStatusLabel("ongoing")).toBe("In progress")
    expect(getPublicStatusLabel("completed")).toBe("Completed")
  })

  it("exposes client-friendly stage labels for every workflow", () => {
    expect(getPublicProgressStages("Assignment").map((stage) => stage.label)).toEqual([
      "Reviewing requirements", "Research and preparation", "Content development", "Content refinement", "Citation review",
      "Language review", "Originality review", "Document formatting", "Final quality check",
    ])
    expect(getPublicProgressStages("Design").map((stage) => stage.label)).toEqual([
      "Reviewing design requirements", "Concept development", "Initial design", "Design development",
      "Visual refinement", "Design revisions", "Preparing final artwork", "Final quality check",
    ])
    expect(getPublicStageDetails("Design", "export-quality-check").progress).toBe(95)
    expect(getPublicStageDetails("Assignment", "drafting").description).toMatch(/being written/i)
    expect(getPublicStageDetails("Assignment", "drafting").nextLabel).toBe("Content refinement")
  })

  it("derives milestone boundaries and calculated progress", () => {
    expect(getPublicMilestones({ category: "Assignment", status: "not-started", progressStage: "humaned" }).every((item) => item.state === "upcoming")).toBe(true)
    expect(getPublicMilestones({ category: "Assignment", status: "ongoing", progressStage: "brief-analysis" })[0].state).toBe("current")
    expect(getPublicMilestones({ category: "Design", status: "ongoing", progressStage: "draft-design" }).slice(0, 3).map((item) => item.state)).toEqual(["complete", "complete", "current"])
    expect(getPublicMilestones({ category: "Assignment", status: "completed", progressStage: "drafting" }).every((item) => item.state === "complete")).toBe(true)
    expect(getPublicProgress("Assignment", "not-started", "humaned")).toBe(0)
    expect(getPublicProgress("Design", "completed", "feedback")).toBe(100)
    expect(getPublicProgress("Dissertation", "ongoing", "ai-draft", 15)).toBe(15)
  })

  it("shows Website milestones and client-friendly progress", () => {
    expect(getPublicProgressStages("Website").map(({ label, progress }) => [label, progress])).toEqual([
      ["Reviewing requirements", 10], ["Preparing website changes", 25], ["Updating the website", 50],
      ["Website testing", 75], ["Website refinement", 85], ["Final quality check", 95],
    ])
    expect(getPublicStageDetails("Website", "testing-qa")).toMatchObject({
      label: "Website testing", progress: 75, nextLabel: "Website refinement", nextProgress: 85,
    })
    expect(getPublicMilestones({ category: "Website", status: "ongoing", progressStage: "testing-qa" }).map(({ state }) => state))
      .toEqual(["complete", "complete", "complete", "current", "upcoming", "upcoming"])
    expect(getPublicProgress("Website", "not-started", "requirements-review")).toBe(0)
    expect(getPublicProgress("Website", "completed", "final-review")).toBe(100)
  })

  it("formats null due dates safely", () => {
    expect(formatPublicDueDate(null)).toBe("No due date available")
  })
})
