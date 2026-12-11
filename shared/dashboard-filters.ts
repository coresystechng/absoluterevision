import { assignmentTypeValues } from "./assignment-workflows.js"
import type { AssignmentPriority, AssignmentStatus, DashboardFilterPreferences } from "../src/types.js"

const priorities: AssignmentPriority[] = ["high", "medium", "low"]
const types = [...assignmentTypeValues]
const statuses = ["not-started", "ongoing", "completed"] as AssignmentStatus[]

export const defaultDashboardFilters: DashboardFilterPreferences = {
  types: [],
  priorities: [],
  statuses: [],
}

export function normalizeDashboardFilters(input: {
  types?: unknown
  priorities?: unknown
  statuses?: unknown
  type?: string | null
  priority?: string | null
  status?: string | null
}): DashboardFilterPreferences {
  return {
    types: normalizeSelection(input.types, input.type, types),
    priorities: normalizeSelection(input.priorities, input.priority, priorities),
    statuses: normalizeSelection(input.statuses, input.status, statuses),
  }
}

function normalizeSelection<T extends string>(
  value: unknown,
  legacyValue: string | null | undefined,
  options: T[],
) {
  const candidates = Array.isArray(value)
    ? value
    : legacyValue && legacyValue !== "all"
      ? [legacyValue]
      : []
  const normalized = options.filter((option) => candidates.includes(option))

  return normalized.length === options.length ? [] : normalized
}
