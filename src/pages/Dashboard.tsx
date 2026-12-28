import { SubmissionsCount } from "@/components/SubmissionsCount"
import { useNewSubmissionsCount } from "@/hooks/useNewSubmissionsCount"
import { useEffect, useMemo, useState } from "react"
import { Link } from "react-router-dom"
import { toast } from "sonner"
import { AlarmClock, BookOpenCheck, Inbox, Plus, Search, SlidersHorizontal, X } from "lucide-react"
import { Switch } from "radix-ui"

import { useWorkspace } from "@/hooks/useWorkspace"
import { AssignmentCard } from "@/components/AssignmentCard"
import { AssignmentDialog } from "@/components/AssignmentDialog"
import { MultiSelectFilter } from "@/components/MultiSelectFilter"
import { Navbar } from "@/components/Navbar"
import { StatePanel } from "@/components/StatePanel"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import { isNotificationsOwner } from "@/api/notifications"
import { useAssignments } from "@/hooks/useAssignments"
import { useTeams } from "@/hooks/useTeams"
import { uploadAssignmentFileSelection } from "@/lib/assignment-file-uploads"
import { assignmentStatuses, getAssignmentStatusLabel } from "@/lib/assignment-status"
import { assignmentTypes, normalizeAssignmentType } from "@/lib/assignment-types"
import { defaultDashboardFilters, matchesDashboardFilters } from "@/lib/dashboard-preferences"
import { deadlineUrgencyStyle, getDeadlineUrgency } from "@/lib/deadline-urgency"
import type {
  Assignment,
  AssignmentFileUpload,
  AssignmentInput,
  AssignmentPriority,
  AssignmentStatus,
  AssignmentType,
  AuthUser,
  DashboardFilterPreferences,
} from "@/types"

type SortField = "deadline" | "name"
type SortDirection = "asc" | "desc"
type DashboardFilterKey = keyof DashboardFilterPreferences

type ActiveFilter = {
  id: string
  key: DashboardFilterKey
  value: AssignmentType | AssignmentPriority | AssignmentStatus
  label: string
}

const priorityOptions: Array<{ value: AssignmentPriority; label: string }> = [
  { value: "high", label: "High" },
  { value: "medium", label: "Medium" },
  { value: "low", label: "Low" },
]

const sortFieldOptions: Array<{ value: SortField; label: string }> = [
  { value: "deadline", label: "Deadline" },
  { value: "name", label: "Assignment Name" },
]

const sortDirectionOptions: Array<{ value: SortDirection; label: string }> = [
  { value: "asc", label: "Ascending" },
  { value: "desc", label: "Descending" },
]

function getDeadlineTime(assignment: Assignment) {
  if (!assignment.dueDate) {
    return null
  }

  return new Date(`${assignment.dueDate}T${assignment.dueTime ?? "00:00"}`).getTime()
}

function matchesSearch(assignment: Assignment, query: string) {
  const normalizedQuery = query.trim().toLowerCase()
  if (!normalizedQuery) return true

  return [
    assignment.title,
    normalizeAssignmentType(assignment.category),
    assignment.priority,
    getAssignmentStatusLabel(assignment.status),
    assignment.teamName,
    assignment.assigneeName,
    assignment.assigneeEmail,
    assignment.notes,
  ]
    .filter(Boolean)
    .some((value) => String(value).toLowerCase().includes(normalizedQuery))
}

function compareAssignments(
  a: Assignment,
  b: Assignment,
  sortField: SortField,
  sortDirection: SortDirection,
) {
  const direction = sortDirection === "asc" ? 1 : -1

  if (sortField === "name") {
    return a.title.localeCompare(b.title, undefined, { sensitivity: "base" }) * direction
  }

  const deadlineA = getDeadlineTime(a)
  const deadlineB = getDeadlineTime(b)

  if (deadlineA === null && deadlineB === null) {
    return a.title.localeCompare(b.title, undefined, { sensitivity: "base" })
  }
  if (deadlineA === null) {
    return 1
  }
  if (deadlineB === null) {
    return -1
  }

  const deadlineComparison = deadlineA - deadlineB
  if (deadlineComparison !== 0) {
    return deadlineComparison * direction
  }

  return a.title.localeCompare(b.title, undefined, { sensitivity: "base" })
}

function getActorName(user: AuthUser) {
  return user.displayName?.trim() || user.email.split("@")[0] || "User"
}

function getActiveFilters(filters: DashboardFilterPreferences): ActiveFilter[] {
  return [
    ...filters.types.map((type) => ({
      id: `type-${type}`,
      key: "types" as const,
      value: type,
      label: type,
    })),
    ...filters.priorities.map((priority) => ({
      id: `priority-${priority}`,
      key: "priorities" as const,
      value: priority,
      label: `${priorityOptions.find(({ value }) => value === priority)?.label ?? priority} priority`,
    })),
    ...filters.statuses.map((status) => ({
      id: `status-${status}`,
      key: "statuses" as const,
      value: status,
      label: getAssignmentStatusLabel(status),
    })),
  ]
}

export function Dashboard({
  user,
  onSignOut,
}: {
  user: AuthUser
  onSignOut: () => void | Promise<void>
}) {
  const { profile } = useWorkspace()
  const [filters, setFilters] = useState<DashboardFilterPreferences>(profile.dashboardFilters)
  const [sortField, setSortField] = useState<SortField>("deadline")
  const [sortDirection, setSortDirection] = useState<SortDirection>("desc")
  const [searchQuery, setSearchQuery] = useState("")
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [workloadView, setWorkloadView] = useState<"mine" | "team">("mine")
  const [deadlinesOpen, setDeadlinesOpen] = useState(false)
  const [activeTeamId, setActiveTeamId] = useState<number | null>(profile.activeTeamId)
  useEffect(() => { setActiveTeamId(profile.activeTeamId) }, [profile.activeTeamId])
  const actorName = getActorName(user)
  const {
    teams,
    members,
    isLoading: teamsLoading,
    error: teamsError,
    reloadTeams,
  } = useTeams(user.id, activeTeamId)
  const activeTeam = useMemo(
    () => teams.find((team) => team.id === activeTeamId) ?? null,
    [activeTeamId, teams],
  )
  const canManageActiveTeam = activeTeam?.role === "admin" || isNotificationsOwner(user.id)
  useEffect(() => {
    if (canManageActiveTeam) setWorkloadView("team")
    else if (activeTeam) setWorkloadView("mine")
  }, [activeTeam, canManageActiveTeam])
  const ownerUserId = import.meta.env.VITE_DROPBOX_OWNER_USER_ID as string | undefined
  const canViewSubmissions = Boolean(ownerUserId && (user.id === ownerUserId || teams.some((team) => team.adminUserId === ownerUserId && team.role === "admin")))
  const newSubmissionsCount = useNewSubmissionsCount(user.id, canViewSubmissions)
  const { assignments, isLoading, isRefreshing, error, reload, create, update, remove } = useAssignments(
    user.id,
    actorName,
    !teamsLoading ? activeTeam?.id ?? null : null,
  )

  useEffect(() => {
    if (teamsLoading) {
      return
    }

    if (teams.length === 0) {
      setActiveTeamId(null)
      return
    }

    if (!activeTeamId || !teams.some((team) => team.id === activeTeamId)) {
      setActiveTeamId(teams[0].id)
    }
  }, [activeTeamId, teams, teamsLoading])

  const filteredAssignments = useMemo(
    () =>
      [...assignments]
        .filter((assignment) => (workloadView === "team" || assignment.assigneeUserId === user.id))
        .filter((assignment) => matchesDashboardFilters(filters, assignment) && matchesSearch(assignment, searchQuery))
        .sort((a, b) => compareAssignments(a, b, sortField, sortDirection)),
    [assignments, filters, searchQuery, sortDirection, sortField, user.id, workloadView],
  )
  const upcomingDeadlines = useMemo(
    () => [...assignments]
      .filter((assignment): assignment is Assignment & { dueDate: string } => (
        Boolean(assignment.dueDate)
        && assignment.status !== "completed"
        && (workloadView === "team" || assignment.assigneeUserId === user.id)
      ))
      .sort((a, b) => (getDeadlineTime(a) ?? Number.POSITIVE_INFINITY) - (getDeadlineTime(b) ?? Number.POSITIVE_INFINITY))
      .slice(0, 6)
      .map((assignment) => ({
        assignment,
        urgency: getDeadlineUrgency(assignment.dueDate, assignment.dueTime),
      })),
    [assignments, user.id, workloadView],
  )
  const nearestDeadline = upcomingDeadlines[0] ?? null
  const activeFilters = getActiveFilters(filters)
  const activeFilterCount = activeFilters.length

  const clearFilter = (key: DashboardFilterKey, value: ActiveFilter["value"]) => {
    setFilters((current) => ({
      ...current,
      [key]: current[key].filter((selected) => selected !== value),
    }))
  }

  const uploadFiles = async (
    assignmentId: number,
    files: AssignmentFileUpload[],
  ) => {
    if (files.length === 0) {
      return false
    }

    const result = await uploadAssignmentFileSelection({
      userId: user.id,
      actorName,
      assignmentId,
      files,
    })
    return result.failed > 0
  }

  const createAssignment = async (input: AssignmentInput, files: AssignmentFileUpload[]) => {
    if (!activeTeam) {
      throw new Error("Create a team before adding assignments.")
    }

    const assignment = await create({
      ...input,
      teamId: activeTeam.id,
      assigneeUserId: input.assigneeUserId ?? user.id,
    })
    return { fileUploadFailed: await uploadFiles(assignment.id, files) }
  }

  return (
    <div className="min-h-screen bg-background">
      <Navbar
        user={user}
        onSignOut={onSignOut}
        activeTeamName={teamsLoading ? undefined : activeTeam?.name ?? null}
        canViewSubmissions={canViewSubmissions}
        newSubmissionsCount={newSubmissionsCount}
      />
      <main className="mx-auto grid max-w-6xl grid-cols-1 gap-6 px-4 py-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h1 className="text-3xl font-semibold tracking-normal">Dashboard</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              Filter and sort team assignments by the work that matters now.
            </p>
          </div>
          {canManageActiveTeam ? (
            <Button onClick={() => setDialogOpen(true)}>
              <Plus className="h-4 w-4" />
              New assignment
            </Button>
          ) : activeTeam ? (
            <div className="sm:text-right">
              <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                Current team
              </p>
              <p className="mt-1 font-medium wrap-anywhere text-foreground">{activeTeam.name}</p>
            </div>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className={`text-sm ${workloadView === "mine" ? "font-medium text-foreground" : "text-muted-foreground"}`}>My assignments</span>
            <Switch.Root
              checked={workloadView === "team"}
              onCheckedChange={(checked) => setWorkloadView(checked ? "team" : "mine")}
              aria-label="Show team assignments"
              className="inline-flex h-6 w-11 shrink-0 items-center rounded-full border border-border bg-muted p-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 data-[state=checked]:border-primary data-[state=checked]:bg-primary"
            >
              <Switch.Thumb className="block h-4 w-4 rounded-full bg-card shadow-sm data-[state=checked]:translate-x-5 motion-safe:transition-transform" />
            </Switch.Root>
            <span className={`text-sm ${workloadView === "team" ? "font-medium text-foreground" : "text-muted-foreground"}`}>Team assignments</span>
          </div>
          {nearestDeadline ? (
            <Button
              type="button"
              variant="outline"
              size="icon"
              className="rounded-full"
              aria-expanded={deadlinesOpen}
              aria-controls="upcoming-deadlines"
              aria-label={deadlinesOpen ? "Hide deadlines" : "Show deadlines"}
              onClick={() => setDeadlinesOpen((open) => !open)}
              style={deadlineUrgencyStyle(nearestDeadline.urgency.closeness)}
            >
              <AlarmClock className="h-4 w-4" />
            </Button>
          ) : null}
        </div>
        {deadlinesOpen && upcomingDeadlines.length > 0 ? (
          <Card id="upcoming-deadlines">
            <CardContent className="grid gap-2 p-4">
              <h2 className="text-sm font-medium">Deadlines</h2>
              {upcomingDeadlines.map(({ assignment, urgency }) => {
                const tone = deadlineUrgencyStyle(urgency.closeness)
                return (
                  <Link
                    key={assignment.id}
                    to={`/assignments/${assignment.id}`}
                    className="flex items-center justify-between gap-3 rounded-md border px-3 py-2 text-sm"
                    style={{ backgroundColor: tone.backgroundColor, borderColor: tone.borderColor }}
                  >
                    <span className="font-medium wrap-anywhere text-foreground">{assignment.title}</span>
                    <span className="shrink-0 font-medium" style={{ color: tone.color }}>{urgency.label}</span>
                  </Link>
                )
              })}
            </CardContent>
          </Card>
        ) : null}

        <div className="flex flex-col gap-3 sm:flex-row">
          {canViewSubmissions ? (
            <Button asChild variant="outline" className="h-11"><Link to="/client-submissions"><Inbox className="h-4 w-4" />Client submissions<SubmissionsCount count={newSubmissionsCount} /></Link></Button>
          ) : null}
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder="Search assignments, type, priority, status, or notes"
              className="h-11 pl-9"
              aria-label="Search assignments"
            />
          </div>
          <Button
            type="button"
            variant="outline"
            className="h-11 justify-center rounded-xl px-4 sm:w-auto"
            aria-expanded={filtersOpen}
            aria-controls="dashboard-filters"
            onClick={() => setFiltersOpen((open) => !open)}
          >
            <SlidersHorizontal className="h-4 w-4" />
            Filter
            {activeFilterCount > 0 ? (
              <span
                className="flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1 text-xs font-semibold text-primary-foreground"
                aria-label={`${activeFilterCount} active ${activeFilterCount === 1 ? "filter" : "filters"}`}
              >
                {activeFilterCount}
              </span>
            ) : null}
          </Button>
        </div>

        {activeFilters.length > 0 ? (
          <div
            className="flex flex-wrap items-center gap-2"
            role="group"
            aria-label="Active assignment filters"
          >
            {activeFilters.map((filter) => (
              <Button
                key={filter.id}
                type="button"
                variant="secondary"
                size="sm"
                className="rounded-md px-3"
                onClick={() => clearFilter(filter.key, filter.value)}
                aria-label={`Remove ${filter.label} filter`}
              >
                {filter.label}
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
            ))}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="px-2"
              onClick={() => setFilters({ ...defaultDashboardFilters })}
            >
              Clear all
            </Button>
          </div>
        ) : null}

        {filtersOpen ? (
          <div
            id="dashboard-filters"
            className="grid gap-3 rounded-md border bg-card p-3 sm:grid-cols-2 lg:grid-cols-5"
          >
          <div className="grid gap-2">
            <span className="text-xs font-semibold uppercase tracking-normal text-muted-foreground">Assignment Type</span>
            <MultiSelectFilter
              value={filters.types}
              options={assignmentTypes}
              allLabel="All Types"
              pluralLabel="types"
              ariaLabel="Filter by assignment type"
              onValueChange={(types) => setFilters((current) => ({ ...current, types }))}
            />
          </div>

          <div className="grid gap-2">
            <span className="text-xs font-semibold uppercase tracking-normal text-muted-foreground">Priority</span>
            <MultiSelectFilter
              value={filters.priorities}
              options={priorityOptions}
              allLabel="All Priorities"
              pluralLabel="priorities"
              ariaLabel="Filter by priority"
              onValueChange={(priorities) => setFilters((current) => ({ ...current, priorities }))}
            />
          </div>

          <div className="grid gap-2">
            <span className="text-xs font-semibold uppercase tracking-normal text-muted-foreground">Status</span>
            <MultiSelectFilter
              value={filters.statuses}
              options={assignmentStatuses}
              allLabel="All Statuses"
              pluralLabel="statuses"
              ariaLabel="Filter by status"
              onValueChange={(statuses) => setFilters((current) => ({ ...current, statuses }))}
            />
          </div>

          <div className="grid gap-2">
            <span className="text-xs font-semibold uppercase tracking-normal text-muted-foreground">Sort By</span>
            <Select value={sortField} onValueChange={(value) => setSortField(value as SortField)}>
              <SelectTrigger aria-label="Sort assignments by">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {sortFieldOptions.map((field) => (
                  <SelectItem key={field.value} value={field.value}>
                    {field.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="grid gap-2">
            <span className="text-xs font-semibold uppercase tracking-normal text-muted-foreground">Order</span>
            <Select value={sortDirection} onValueChange={(value) => setSortDirection(value as SortDirection)}>
              <SelectTrigger aria-label="Sort direction">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {sortDirectionOptions.map((direction) => (
                  <SelectItem key={direction.value} value={direction.value}>
                    {direction.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          </div>
        ) : null}

        {teamsLoading ? (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <Skeleton className="h-36" />
            <Skeleton className="h-36" />
            <Skeleton className="h-36" />
            <Skeleton className="h-36" />
          </div>
        ) : teamsError && teams.length === 0 ? (
          <StatePanel tone="error" title="Could not load your teams" description="Your workspace is temporarily unavailable." primaryAction={{ label: "Try again", onClick: () => void reloadTeams() }} live="assertive" />
        ) : !activeTeam ? (
          <StatePanel title="Create a team to get started" description="Assignments belong to a team workspace." />
        ) : isLoading ? (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <Skeleton className="h-36" /><Skeleton className="h-36" /><Skeleton className="h-36" />
          </div>
        ) : error && assignments.length === 0 ? (
          <StatePanel tone="error" title="Could not load assignments" description="Your assignments are temporarily unavailable." primaryAction={{ label: "Try again", onClick: () => void reload() }} live="assertive" />
        ) : filteredAssignments.length > 0 ? (
          <div className="grid grid-cols-1 gap-4" aria-busy={isRefreshing || undefined}>
          {error ? <StatePanel context="inline" tone="warning" title="Could not refresh assignments" description="Showing the last available results." primaryAction={{ label: "Try again", onClick: () => void reload() }} live="polite" /> : null}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {filteredAssignments.map((assignment) => (
              <AssignmentCard
                key={assignment.id}
                assignment={assignment}
                onUpdate={async (input, files) => {
                  await update(assignment.id, {
                    ...input,
                    teamId: assignment.teamId,
                    assigneeUserId: input.assigneeUserId ?? assignment.assigneeUserId,
                  })
                  return { fileUploadFailed: await uploadFiles(assignment.id, files) }
                }}
                onDelete={async () => {
                  await remove(assignment.id)
                  toast.success("Assignment deleted")
                }}
                canManage={assignment.currentUserRole === "admin"}
                teamMembers={members}
              />
            ))}
          </div>
          </div>
        ) : searchQuery.trim() || activeFilterCount > 0 ? (
          <StatePanel icon={BookOpenCheck} title="No assignments match this view" description="Clear the search or filters to see other assignments." />
        ) : (
          <Card>
            <CardContent className="flex flex-col items-center justify-center px-6 py-14 text-center">
              <div className="flex h-16 w-16 items-center justify-center rounded-full border bg-muted">
                <BookOpenCheck className="h-8 w-8 text-muted-foreground" />
              </div>
              <h2 className="mt-6 text-lg font-semibold">No assignments yet</h2>
              <p className="mt-2 max-w-md text-sm leading-6 text-muted-foreground">
                Create your first assignment or switch filters to review existing work.
              </p>
              {canManageActiveTeam ? (
                <Button className="mt-6" onClick={() => setDialogOpen(true)}>
                  Create your first assignment
                </Button>
              ) : null}
            </CardContent>
          </Card>
        )}
      </main>

      <AssignmentDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        teamId={activeTeam?.id}
        teamMembers={members}
        canAssign={canManageActiveTeam}
        onSave={createAssignment}
      />
    </div>
  )
}
