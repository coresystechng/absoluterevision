export type TeamRole = "admin" | "member"
export type AssignmentFileCategory =
  | "brief"
  | "lecture-notes"
  | "slides"
  | "guide"
  | "draft"
  | "final"
  | "other"
export type AssignmentStatus = "not-started" | "ongoing" | "completed"
export type ReviewState = "awaiting-review" | "revision-requested" | null

export const clientDocumentCategories = ["brief", "lecture-notes", "slides", "guide"] as const
export const memberUploadCategories = ["draft", "final", "other"] as const

export const blockedReasons = [
  "missing-lecture-materials",
  "incomplete-instructions",
  "missing-access",
  "unclear-requirements",
  "technical-difficulties",
  "other",
] as const

export type BlockedReason = (typeof blockedReasons)[number]

export const blockedReasonLabels: Record<BlockedReason, string> = {
  "missing-lecture-materials": "Missing lecture materials",
  "incomplete-instructions": "Incomplete instructions",
  "missing-access": "Missing access credentials",
  "unclear-requirements": "Unclear requirements",
  "technical-difficulties": "Technical difficulties",
  other: "Other",
}

export type PermissionActor = {
  userId: string
  role: TeamRole | null
  isOwner: boolean
  assigneeUserId: string | null
  status: AssignmentStatus
  reviewState?: ReviewState
}

export function isWorkspaceOwner(userId: string | null | undefined, ownerUserId: string | null | undefined) {
  return Boolean(userId && ownerUserId && userId === ownerUserId)
}

export function isTeamAdmin(actor: Pick<PermissionActor, "role" | "isOwner">) {
  return actor.isOwner || actor.role === "admin"
}

export function isCurrentAssignee(actor: Pick<PermissionActor, "userId" | "assigneeUserId" | "role">) {
  return Boolean(actor.role && actor.assigneeUserId && actor.assigneeUserId === actor.userId)
}

export function canViewAssignment(actor: Pick<PermissionActor, "role" | "isOwner">) {
  return actor.isOwner || actor.role === "admin" || actor.role === "member"
}

export function canViewSensitiveAssignmentDetails(actor: PermissionActor) {
  return isTeamAdmin(actor) || isCurrentAssignee(actor)
}

export function canViewAssignmentActivity(actor: PermissionActor) {
  return isTeamAdmin(actor) || isCurrentAssignee(actor)
}

export function canEditAssignment(actor: PermissionActor) {
  return isTeamAdmin(actor)
}

export function canChangeStatus(actor: PermissionActor) {
  return isTeamAdmin(actor)
}

export function canUpdateProgress(actor: PermissionActor) {
  if (actor.status === "completed") return false
  return isTeamAdmin(actor) || isCurrentAssignee(actor)
}

export function canManageFiles(actor: PermissionActor) {
  return isTeamAdmin(actor) || isCurrentAssignee(actor)
}

export function canDownloadAssignmentFileAccess(actor: PermissionActor) {
  return canManageFiles(actor)
}

export function canUploadFileCategory(actor: PermissionActor, category: string) {
  if (!canManageFiles(actor)) return false
  if (actor.status === "completed" && !isTeamAdmin(actor)) return false
  if (isTeamAdmin(actor)) return true
  return (memberUploadCategories as readonly string[]).includes(category)
}

export function canDeleteFile(actor: PermissionActor, file: { userId: string; category: string }) {
  if (isTeamAdmin(actor)) return true
  if (!isCurrentAssignee(actor) || actor.status === "completed") return false
  if (actor.reviewState === "awaiting-review") return false
  if (file.userId !== actor.userId) return false
  return (memberUploadCategories as readonly string[]).includes(file.category)
}

export function canReplaceFile(actor: PermissionActor, file: { userId: string; category: string }) {
  return canDeleteFile(actor, file)
}

export function canSubmitForReview(actor: PermissionActor, input: { progressStage: string; finalStage: string }) {
  if (!isCurrentAssignee(actor) && !isTeamAdmin(actor)) return false
  if (actor.status !== "ongoing") return false
  if (actor.reviewState === "awaiting-review") return false
  return input.progressStage === input.finalStage
}

export function canApproveReview(actor: PermissionActor) {
  return isTeamAdmin(actor)
}

export function canRequestExtension(actor: PermissionActor) {
  return actor.status !== "completed" && (isTeamAdmin(actor) || isCurrentAssignee(actor))
}

export function canCollaborateOnAssignment(actor: PermissionActor) {
  return isTeamAdmin(actor) || isCurrentAssignee(actor)
}

export function canManageMembers(actor: Pick<PermissionActor, "role" | "isOwner">) {
  return isTeamAdmin(actor)
}

export function canManageIntegrations(actor: Pick<PermissionActor, "isOwner">) {
  return actor.isOwner
}

export function canPromoteMembers(actor: Pick<PermissionActor, "isOwner">) {
  return actor.isOwner
}

export function canDeleteTeam(actor: Pick<PermissionActor, "isOwner">) {
  return actor.isOwner
}

export function canViewClientSubmissions(input: {
  userId: string
  ownerUserId: string | null
  isAdminOfOwnerTeam: boolean
}) {
  return isWorkspaceOwner(input.userId, input.ownerUserId) || input.isAdminOfOwnerTeam
}

export function canViewTeamAnalytics(actor: Pick<PermissionActor, "role" | "isOwner">) {
  return isTeamAdmin(actor)
}

export function isClientDocumentCategory(category: string): category is (typeof clientDocumentCategories)[number] {
  return (clientDocumentCategories as readonly string[]).includes(category)
}

export function isMemberUploadCategory(category: string): category is AssignmentFileCategory {
  return (memberUploadCategories as readonly string[]).includes(category)
}

export function assignmentCapabilities(actor: PermissionActor) {
  return {
    canViewAssignment: canViewAssignment(actor),
    canViewSensitiveAssignmentDetails: canViewSensitiveAssignmentDetails(actor),
    canViewAssignmentActivity: canViewAssignmentActivity(actor),
    canEditAssignment: canEditAssignment(actor),
    canUpdateProgress: canUpdateProgress(actor),
    canChangeStatus: canChangeStatus(actor),
    canManageFiles: canManageFiles(actor),
    canSubmitForReview: actor.status === "ongoing" && actor.reviewState !== "awaiting-review"
      && (isTeamAdmin(actor) || isCurrentAssignee(actor)),
    canApproveReview: canApproveReview(actor),
    canRequestExtension: canRequestExtension(actor),
    canCollaborateOnAssignment: canCollaborateOnAssignment(actor),
    canManageMembers: canManageMembers(actor),
    canManageIntegrations: canManageIntegrations(actor),
  }
}
