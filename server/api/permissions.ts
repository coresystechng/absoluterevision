import {
  assignmentCapabilities,
  canDeleteFile,
  canDownloadAssignmentFileAccess,
  canManageFiles,
  canUpdateProgress,
  canUploadFileCategory,
  isTeamAdmin,
  isWorkspaceOwner,
  type PermissionActor,
  type ReviewState,
  type TeamRole,
} from "../../shared/permissions.js"
import { HttpError } from "./http.js"

export function configuredOwnerUserId() {
  return process.env.DROPBOX_OWNER_USER_ID?.trim() || process.env.VITE_DROPBOX_OWNER_USER_ID?.trim() || null
}

export function actorIsOwner(userId: string) {
  return isWorkspaceOwner(userId, configuredOwnerUserId())
}

export function permissionActor(input: {
  userId: string
  role: TeamRole | null | undefined
  assigneeUserId: string | null | undefined
  status: string
  reviewState?: string | null
}): PermissionActor {
  const status = input.status === "completed" || input.status === "ongoing" ? input.status : "not-started"
  const reviewState: ReviewState = input.reviewState === "awaiting-review" || input.reviewState === "revision-requested"
    ? input.reviewState
    : null
  return {
    userId: input.userId,
    role: input.role === "admin" || input.role === "member" ? input.role : actorIsOwner(input.userId) ? "admin" : null,
    isOwner: actorIsOwner(input.userId),
    assigneeUserId: input.assigneeUserId ?? null,
    status,
    reviewState,
  }
}

export function requireTeamAdminActor(actor: PermissionActor, message = "Only team admins can do that.") {
  if (!isTeamAdmin(actor)) throw new HttpError(403, message)
}

export function requireProgressActor(actor: PermissionActor) {
  if (!canUpdateProgress(actor)) {
    throw new HttpError(403, actor.status === "completed"
      ? "Completed assignments stay locked until they are reopened."
      : "Only the current assignee or a team admin can update progress.")
  }
}

export function requireFileAccess(actor: PermissionActor) {
  if (!canManageFiles(actor) && !canDownloadAssignmentFileAccess(actor)) {
    throw new HttpError(403, "Only team admins or the current assignee can access these files.")
  }
}

export function requireUploadCategory(actor: PermissionActor, category: string) {
  if (!canUploadFileCategory(actor, category)) {
    throw new HttpError(403, "You can only upload eligible files for assignments currently assigned to you.")
  }
}

export function requireDeleteFile(actor: PermissionActor, file: { userId: string; category: string }) {
  if (!canDeleteFile(actor, file)) {
    throw new HttpError(403, "You can only remove eligible files you uploaded before review.")
  }
}

export { assignmentCapabilities }
