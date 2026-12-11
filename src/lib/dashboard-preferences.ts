import { normalizeAssignmentType } from "@/lib/assignment-types"
import type { Assignment, AssignmentPriority, AssignmentStatus, AssignmentType, DashboardFilterPreferences } from "@/types"
export { defaultDashboardFilters, normalizeDashboardFilters } from "../../shared/dashboard-filters"

export function matchesDashboardFilters(
  filters: DashboardFilterPreferences,
  assignment: Assignment,
) {
  const assignmentType = normalizeAssignmentType(assignment.category)

  return (
    matchesSelection<AssignmentType>(filters.types, assignmentType) &&
    matchesSelection<AssignmentPriority>(filters.priorities, assignment.priority) &&
    matchesSelection<AssignmentStatus>(filters.statuses, assignment.status)
  )
}

function matchesSelection<T extends string>(selection: T[], value: T) {
  return selection.length === 0 || selection.includes(value)
}
