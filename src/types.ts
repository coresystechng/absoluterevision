import type { AssignmentType } from "../shared/assignment-workflows.js"

export type { AssignmentProgressStage, AssignmentType } from "../shared/assignment-workflows.js"

export type AssignmentPriority = "high" | "medium" | "low"

export type AssignmentStatus =
  | "not-started"
  | "ongoing"
  | "completed"

export type AssignmentActivityAction = "created" | "updated"

export type TeamRole = "admin" | "member"

export type AssignmentFileCategory =
  | "brief"
  | "lecture-notes"
  | "slides"
  | "guide"
  | "draft"
  | "final"
  | "other"

export type AssignmentFileStatus = "uploading" | "ready" | "failed" | "deleted"

export type Assignment = {
  id: number
  trackingCode: string
  userId: string
  teamId: number
  teamName: string
  currentUserRole: TeamRole
  assigneeUserId: string
  assigneeName: string | null
  assigneeEmail: string | null
  title: string
  category: AssignmentType | null
  priority: AssignmentPriority
  status: AssignmentStatus
  progressStage: string
  dueDate: string | null
  dueTime: string | null
  progress: number
  notes: string | null
  reviewState?: "awaiting-review" | "revision-requested" | null
  reviewRevision?: number
  blocked?: boolean
  blockedReason?: string | null
  blockedMessage?: string | null
  createdAt: string
  updatedAt: string
}

export type AssignmentInput = {
  teamId?: number
  assigneeUserId?: string
  title: string
  category?: AssignmentType | null
  priority?: AssignmentPriority
  status?: AssignmentStatus
  progressStage?: string
  dueDate?: string | null
  dueTime?: string | null
  progress?: number
  notes?: string | null
}

export type AssignmentActivity = {
  id: number
  assignmentId: number
  userId: string
  actorName: string
  action: AssignmentActivityAction
  message: string
  createdAt: string
}

export type AssignmentFile = {
  id: number
  assignmentId: number
  userId: string
  provider: "dropbox"
  providerFileId: string
  providerFolderId: string | null
  name: string
  mimeType: string
  sizeBytes: number
  category: AssignmentFileCategory
  webViewLink: string | null
  webContentLink: string | null
  status: AssignmentFileStatus
  createdAt: string
  updatedAt: string
}

export type AssignmentFileUpload = {
  file: File
  category: AssignmentFileCategory
}

export type UserProfile = {
  id: string
  email: string
  displayName: string | null
  activeTeamId: number | null
  dashboardFilters: DashboardFilterPreferences
  createdAt: string
}

export type DashboardFilterPreferences = {
  types: AssignmentType[]
  priorities: AssignmentPriority[]
  statuses: AssignmentStatus[]
}

export type Team = {
  id: number
  name: string
  adminUserId: string
  role: TeamRole
  memberCount: number
  createdAt: string
  updatedAt: string
}

export type TeamMember = {
  id: number
  teamId: number
  userId: string
  email: string
  displayName: string | null
  role: TeamRole
  createdAt: string
}

export type AuthUser = {
  id: string
  email: string
  displayName: string | null
}

export type ThemePreference = "light" | "dark" | "system"
