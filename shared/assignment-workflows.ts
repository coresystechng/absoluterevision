export const assignmentTypeValues = [
  "Design",
  "Copywriting",
  "Dissertation",
  "Assignment",
  "Presentation",
  "Website",
] as const

export type AssignmentType = (typeof assignmentTypeValues)[number]
export type WorkflowTone = "success" | "warning" | "danger" | "info" | "neutral"
export type ProgressTone = WorkflowTone | "purple" | "near-complete"

export type WorkflowStageDefinition = {
  value: string
  label: string
  publicLabel: string
  description: string
  progress: number
  tone: ProgressTone
  optional?: boolean
}

export type ResolvedWorkflowProgress = {
  stage: string
  label: string
  publicLabel: string
  description: string
  progress: number
  tone: ProgressTone
  optional: boolean
  legacy: boolean
  position: number | null
  total: number
  next: { value: string; label: string; publicLabel: string; progress: number } | null
}

function stage(
  value: string,
  label: string,
  publicLabel: string,
  description: string,
  progress: number,
  optional = false,
): WorkflowStageDefinition {
  return { value, label, publicLabel, description, progress, tone: getProgressTone(progress), optional }
}

export function getProgressTone(progress: number): ProgressTone {
  if (progress <= 0) return "neutral"
  if (progress <= 25) return "warning"
  if (progress <= 60) return "info"
  if (progress <= 85) return "purple"
  if (progress < 100) return "near-complete"
  return "success"
}

const assignmentWorkflow = [
  stage("brief-analysis", "Brief Analysis", "Reviewing requirements", "We are reviewing the brief, marking criteria, and any files you supplied so the work matches what is required.", 5),
  stage("research", "Research", "Research and preparation", "We are gathering sources and preparing the material needed before writing begins.", 15),
  stage("drafting", "Drafting", "Content development", "The main content of your assignment is being written.", 40),
  stage("content-refinement", "Content Refinement", "Content refinement", "The draft is being revised for structure, argument, and clarity.", 60),
  stage("referencing", "Referencing", "Citation review", "Citations and the reference list are being checked against the required style.", 70),
  stage("grammar-check", "Grammar Check", "Language review", "Grammar, spelling, and language are being reviewed.", 80),
  stage("plagiarism-check", "Plagiarism Check", "Originality review", "The work is being checked for originality.", 85),
  stage("formatting", "Formatting", "Document formatting", "Layout, headings, and document presentation are being finalised.", 90),
  stage("final-review", "Final Review", "Final quality check", "A final quality check is underway before the work is ready for completion.", 95),
] as const satisfies readonly WorkflowStageDefinition[]

const dissertationWorkflow = [
  stage("requirements-review", "Requirements Review", "Reviewing requirements", "We are reviewing the dissertation brief, handbook requirements, and any materials you provided.", 5),
  stage("research-planning", "Research Planning", "Research planning", "The research focus, scope, and plan for the dissertation are being prepared.", 10),
  stage("introduction", "Introduction", "Introduction", "The introduction is being written, including the aims and structure of the dissertation.", 15),
  stage("literature-review", "Literature Review", "Literature review", "Relevant research is being reviewed and written up.", 30),
  stage("methodology", "Methodology", "Research methodology", "The research methods and approach are being written and checked against the brief.", 40),
  stage("data-collection", "Data Collection", "Data collection", "Primary data collection is underway where the project requires it.", 50, true),
  stage("data-analysis", "Data Analysis", "Data analysis", "The collected or available data is being analysed.", 65, true),
  stage("results-discussion", "Results & Discussion", "Findings and discussion", "The findings are being presented and discussed.", 75),
  stage("conclusion", "Conclusion", "Conclusion and recommendations", "The conclusion and any recommendations are being written.", 80),
  stage("referencing", "Referencing", "Citation review", "Citations and the reference list are being checked against the required style.", 85),
  stage("proofreading", "Proofreading", "Language and consistency review", "Language, consistency, and academic tone are being reviewed.", 90),
  stage("originality-check", "Originality Check", "Originality review", "The dissertation is being checked for originality.", 93),
  stage("formatting", "Formatting", "Document formatting", "Layout, headings, and document presentation are being finalised.", 95),
  stage("final-review", "Final Review", "Final quality check", "A final quality check is underway before the work is ready for completion.", 98),
] as const satisfies readonly WorkflowStageDefinition[]

const designWorkflow = [
  stage("brief-analysis", "Brief Analysis", "Reviewing design requirements", "We are reviewing the design brief, audience, and any reference material you supplied.", 5),
  stage("concept-development", "Concept Development", "Concept development", "Initial concepts and creative direction are being developed.", 15),
  stage("draft-design", "Draft Design", "Initial design", "Early design drafts are being prepared.", 30),
  stage("main-design", "Main Design", "Design development", "The main design is being developed from the selected direction.", 55),
  stage("refinement", "Refinement", "Visual refinement", "Visual details, layout, and finish are being refined.", 70),
  stage("revisions", "Revisions", "Design revisions", "Requested design revisions are being applied.", 80),
  stage("final-artwork", "Final Artwork", "Preparing final artwork", "Final artwork files are being prepared.", 90),
  stage("export-quality-check", "Export & Quality Check", "Final quality check", "Exported files are undergoing a final quality check.", 95),
] as const satisfies readonly WorkflowStageDefinition[]

const copywritingWorkflow = [
  stage("brief-analysis", "Brief Analysis", "Reviewing requirements", "We are reviewing the brief, audience, and purpose of the copy.", 5),
  stage("audience-research", "Audience Research", "Audience and topic research", "The audience and topic are being researched so the copy can be pitched correctly.", 15),
  stage("content-outline", "Content Outline", "Content planning", "The structure and key messages of the copy are being planned.", 25),
  stage("first-draft", "First Draft", "Writing", "The first draft of the copy is being written.", 50),
  stage("copy-refinement", "Copy Refinement", "Content refinement", "The draft is being revised for clarity, flow, and impact.", 70),
  stage("tone-brand-review", "Tone & Brand Review", "Style and consistency review", "Tone, voice, and brand consistency are being reviewed.", 80),
  stage("proofreading", "Proofreading", "Proofreading", "The copy is being proofread for language and accuracy.", 90),
  stage("final-review", "Final Review", "Final quality check", "A final quality check is underway before the work is ready for completion.", 95),
] as const satisfies readonly WorkflowStageDefinition[]

const presentationWorkflow = [
  stage("brief-analysis", "Brief Analysis", "Reviewing requirements", "We are reviewing the presentation brief, audience, and required outcomes.", 5),
  stage("research", "Research", "Research and preparation", "Source material is being gathered and prepared for the slides.", 15),
  stage("slide-outline", "Slide Outline", "Presentation planning", "The slide structure and narrative are being planned.", 25),
  stage("content-development", "Content Development", "Developing slide content", "Slide content is being written and organised.", 45),
  stage("slide-design", "Slide Design", "Slide design", "The visual design of the slides is being developed.", 65),
  stage("visuals-graphics", "Visuals & Graphics", "Visual enhancements", "Charts, images, and other visual elements are being added.", 75),
  stage("speaker-notes", "Speaker Notes", "Preparing presentation notes", "Speaker notes are being prepared where they are required.", 85, true),
  stage("formatting", "Formatting", "Layout and consistency review", "Slide layout, alignment, and consistency are being reviewed.", 90),
  stage("final-review", "Final Review", "Final quality check", "A final quality check is underway before the work is ready for completion.", 95),
] as const satisfies readonly WorkflowStageDefinition[]

const websiteWorkflow = [
  stage("requirements-review", "Requirements Review", "Reviewing requirements", "We are reviewing your requested website changes and any materials you supplied.", 10),
  stage("preparation", "Preparation", "Preparing website changes", "We are preparing the content and files needed for your update.", 25),
  stage("implementation", "Implementation", "Updating the website", "We are applying the requested changes to your website.", 50),
  stage("testing-qa", "Testing & QA", "Website testing", "We are checking how the changes look and work across devices.", 75),
  stage("refinement", "Refinement", "Website refinement", "We are making adjustments based on testing and feedback.", 85),
  stage("final-review", "Final Review", "Final quality check", "We are checking the website update against your original request.", 95),
] as const satisfies readonly WorkflowStageDefinition[]

export type AssignmentProgressStage = string

export const assignmentWorkflows = {
  Design: designWorkflow,
  Copywriting: copywritingWorkflow,
  Dissertation: dissertationWorkflow,
  Assignment: assignmentWorkflow,
  Presentation: presentationWorkflow,
  Website: websiteWorkflow,
} as const satisfies Record<AssignmentType, readonly WorkflowStageDefinition[]>

const legacyInternalLabels: Record<string, string> = {
  "ai-draft": "AI Draft",
  humaned: "Humaned",
  "grammar-check": "Grammar Check",
  "ai-plagiarism-check": "AI Plagiarism Check",
  "plagiarism-check": "Plagiarism Check",
  "text-format": "Text Format",
  review: "Review",
  "final-review": "Final Review",
  concept: "Concept",
  drafts: "Drafts",
  "main-design": "Main Design",
  feedback: "Feedback",
  "clean-up": "Clean Up",
  "not-started": "Not Started",
  "in-progress": "In Progress",
}

const legacyPublicLabels: Record<string, string> = {
  "ai-draft": "Work in progress",
  humaned: "Work in progress",
  "grammar-check": "Language review",
  "ai-plagiarism-check": "Originality review",
  "plagiarism-check": "Originality review",
  "text-format": "Document formatting",
  review: "Final quality check",
  "final-review": "Final quality check",
  concept: "Concept development",
  drafts: "Initial design",
  "main-design": "Design development",
  feedback: "Work in progress",
  "clean-up": "Visual refinement",
  "not-started": "Received",
  "in-progress": "Work in progress",
}

/** Explicit, category-aware compatibility map. `null` means the legacy value is ambiguous. */
const legacyStageMappings: Record<AssignmentType, Record<string, string | null>> = {
  Assignment: {
    "ai-draft": "drafting",
    humaned: "content-refinement",
    "grammar-check": "grammar-check",
    "ai-plagiarism-check": "plagiarism-check",
    "plagiarism-check": "plagiarism-check",
    "text-format": "formatting",
    review: "final-review",
    "final-review": "final-review",
    done: "final-review",
    completed: "final-review",
    "not-started": null,
    "in-progress": null,
  },
  Copywriting: {
    "ai-draft": "first-draft",
    humaned: "copy-refinement",
    "grammar-check": "proofreading",
    "ai-plagiarism-check": null,
    "plagiarism-check": null,
    "text-format": null,
    review: "final-review",
    "final-review": "final-review",
    done: "final-review",
    completed: "final-review",
    "not-started": null,
    "in-progress": null,
  },
  Dissertation: {
    "ai-draft": null,
    humaned: null,
    "grammar-check": "proofreading",
    "ai-plagiarism-check": "originality-check",
    "plagiarism-check": "originality-check",
    "text-format": "formatting",
    review: "final-review",
    "final-review": "final-review",
    done: "final-review",
    completed: "final-review",
    "not-started": null,
    "in-progress": null,
  },
  Presentation: {
    "ai-draft": null,
    humaned: null,
    "grammar-check": null,
    "ai-plagiarism-check": null,
    "plagiarism-check": null,
    "text-format": "formatting",
    review: "final-review",
    "final-review": "final-review",
    done: "final-review",
    completed: "final-review",
    "not-started": null,
    "in-progress": null,
  },
  Website: {
    review: "final-review",
    "final-review": "final-review",
    done: "final-review",
    completed: "final-review",
    "not-started": null,
    "in-progress": null,
  },
  Design: {
    concept: "concept-development",
    drafts: "draft-design",
    "main-design": "main-design",
    feedback: null,
    "clean-up": "refinement",
    "final-review": "export-quality-check",
    "ai-draft": null,
    humaned: null,
    "grammar-check": null,
    "ai-plagiarism-check": null,
    "plagiarism-check": null,
    "text-format": null,
    review: "export-quality-check",
    done: "export-quality-check",
    completed: "export-quality-check",
    "not-started": null,
    "in-progress": null,
  },
}

export function isAssignmentType(value: unknown): value is AssignmentType {
  return typeof value === "string" && assignmentTypeValues.some((type) => type === value)
}

export function getAssignmentWorkflow(type: AssignmentType): readonly WorkflowStageDefinition[] {
  return assignmentWorkflows[type]
}

export function isWorkflowStageForType(type: AssignmentType, value: unknown): value is string {
  return typeof value === "string" && getAssignmentWorkflow(type).some((item) => item.value === value)
}

export function getWorkflowStageDefinition(type: AssignmentType, value: string | null | undefined) {
  return getAssignmentWorkflow(type).find((item) => item.value === value) ?? null
}

export function mapLegacyWorkflowStage(type: AssignmentType, value: string | null | undefined): string | null {
  if (!value) return null
  if (isWorkflowStageForType(type, value)) return value
  const mapped = legacyStageMappings[type][value]
  return mapped ?? null
}

export function isAmbiguousLegacyStage(type: AssignmentType, value: string | null | undefined) {
  return Boolean(value) && !isWorkflowStageForType(type, value) && mapLegacyWorkflowStage(type, value) === null
}

export function getInitialWorkflowStage(type: AssignmentType): string {
  return getAssignmentWorkflow(type)[0].value
}

export function getFinalWorkflowStage(type: AssignmentType): string {
  return getAssignmentWorkflow(type).at(-1)!.value
}

export function getNextWorkflowStage(type: AssignmentType, value: string | null | undefined) {
  const workflow = getAssignmentWorkflow(type)
  const index = workflow.findIndex((item) => item.value === value)
  return index >= 0 ? workflow[index + 1] ?? null : null
}

export function calculateAssignmentProgress(
  status: "not-started" | "ongoing" | "completed",
  type: AssignmentType,
  stageValue: string | null | undefined,
  recordedProgress = 0,
) {
  if (status === "not-started") return 0
  if (status === "completed") return 100
  const resolved = resolveWorkflowStage(type, stageValue)
  if (resolved) return resolved.progress
  return Math.min(99, Math.max(1, Number.isFinite(recordedProgress) ? recordedProgress : 0))
}

export function resolveWorkflowStage(type: AssignmentType, value: string | null | undefined) {
  const current = getWorkflowStageDefinition(type, value)
  if (current) return current
  const mapped = mapLegacyWorkflowStage(type, value)
  return mapped ? getWorkflowStageDefinition(type, mapped) : null
}

export function normalizeWorkflowStage(type: AssignmentType, value: string | null | undefined): string {
  return resolveWorkflowStage(type, value)?.value ?? (value?.trim() || getInitialWorkflowStage(type))
}

export function getWorkflowStage(
  type: AssignmentType,
  value: string | null | undefined,
  recordedProgress = 0,
): WorkflowStageDefinition {
  const resolved = resolveWorkflowStage(type, value)
  if (resolved) return resolved
  const progress = Math.min(99, Math.max(0, recordedProgress))
  const key = value?.trim() || "legacy"
  return {
    value: key,
    label: legacyInternalLabels[key] ?? "Previous stage",
    publicLabel: legacyPublicLabels[key] ?? "Work in progress",
    description: "This assignment is still recorded on a previous progress stage. An administrator can move it onto the current workflow when ready.",
    progress,
    tone: getProgressTone(progress),
  }
}

export function resolveAssignmentProgress(input: {
  type: AssignmentType
  status: "not-started" | "ongoing" | "completed"
  stage: string | null | undefined
  recordedProgress?: number
}): ResolvedWorkflowProgress {
  const workflow = getAssignmentWorkflow(input.type)
  if (input.status === "not-started") {
    return {
      stage: input.stage ?? "",
      label: "Not started",
      publicLabel: "Received",
      description: "Your assignment has been received. Work has not started yet.",
      progress: 0,
      tone: "neutral",
      optional: false,
      legacy: false,
      position: null,
      total: workflow.length,
      next: workflow[0]
        ? { value: workflow[0].value, label: workflow[0].label, publicLabel: workflow[0].publicLabel, progress: workflow[0].progress }
        : null,
    }
  }

  const resolved = resolveWorkflowStage(input.type, input.stage)
  const recorded = input.recordedProgress ?? 0
  const view = resolved ?? getWorkflowStage(input.type, input.stage, recorded)
  const progress = input.status === "completed" ? 100 : resolved ? resolved.progress : Math.min(99, Math.max(0, recorded))
  const index = resolved ? workflow.findIndex((item) => item.value === resolved.value) : -1
  const next = input.status === "completed" ? null : index >= 0 ? workflow[index + 1] ?? null : null

  return {
    stage: view.value,
    label: view.label,
    publicLabel: view.publicLabel,
    description: input.status === "completed"
      ? "This assignment is complete."
      : view.description,
    progress,
    tone: getProgressTone(progress),
    optional: Boolean(view.optional),
    legacy: !resolved,
    position: index >= 0 ? index + 1 : null,
    total: workflow.length,
    next: next ? { value: next.value, label: next.label, publicLabel: next.publicLabel, progress: next.progress } : null,
  }
}

export function workflowProgressMap() {
  return Object.fromEntries(
    Object.entries(assignmentWorkflows).map(([category, workflow]) => [
      category,
      Object.fromEntries(workflow.map(({ value, progress }) => [value, progress])),
    ]),
  ) as Record<AssignmentType, Record<string, number>>
}

export function workflowLabelMap() {
  return Object.fromEntries(
    Object.entries(assignmentWorkflows).map(([category, workflow]) => [
      category,
      Object.fromEntries(workflow.map(({ value, label }) => [value, label])),
    ]),
  ) as Record<AssignmentType, Record<string, string>>
}

export function listLegacyMigrationPlan(type: AssignmentType, value: string | null | undefined) {
  if (isWorkflowStageForType(type, value)) {
    return { kind: "current" as const, nextStage: value, }
  }
  const mapped = mapLegacyWorkflowStage(type, value)
  if (mapped) return { kind: "mapped" as const, nextStage: mapped }
  return { kind: "ambiguous" as const, nextStage: value ?? null }
}
