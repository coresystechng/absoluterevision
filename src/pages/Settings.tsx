import { useEffect, useState } from "react"
import { toast } from "sonner"
import { ArrowLeft, MoreHorizontal, Pencil, Plus, Trash2, UserMinus, UserPlus, UsersRound } from "lucide-react"
import { useLocation, useNavigate } from "react-router-dom"

import { removeAll } from "@/api/assignments"
import { isNotificationsOwner } from "@/api/notifications"
import {
  updateActiveTeamSelection,
  updateDashboardFilters,
  updateProfile,
} from "@/api/users"
import { ConfirmDialog } from "@/components/ConfirmDialog"
import { SignupInvitations } from "@/components/SignupInvitations"
import { MultiSelectFilter } from "@/components/MultiSelectFilter"
import { Navbar } from "@/components/Navbar"
import { NotificationPushSettings } from "@/components/NotificationPushSettings"
import { NotificationSoundSettings } from "@/components/NotificationSoundSettings"
import { StatePanel } from "@/components/StatePanel"
import { ThemeToggle } from "@/components/ThemeToggle"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Separator } from "@/components/ui/separator"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { useWorkspace } from "@/hooks/useWorkspace"
import { purgeTeamAssignments, workspaceKeys } from "@/lib/workspace-cache"
import { useTeams } from "@/hooks/useTeams"
import { assignmentStatuses } from "@/lib/assignment-status"
import { assignmentTypes } from "@/lib/assignment-types"
import type {
  AssignmentPriority,
  AuthUser,
  DashboardFilterPreferences,
} from "@/types"

const priorityOptions: Array<{ value: AssignmentPriority; label: string }> = [
  { value: "high", label: "High" },
  { value: "medium", label: "Medium" },
  { value: "low", label: "Low" },
]

const createTeamValue = "create-new-team"

function getMemberInitials(displayName: string | null, email: string) {
  return (displayName || email)
    .split(/[ .@_-]/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join("")
}

export function Settings({
  user,
  onSignOut,
}: {
  user: AuthUser
  onSignOut: () => void | Promise<void>
}) {
  const { profile, updateProfile: patchProfile, client } = useWorkspace()
  const { state } = useLocation()
  const navigate = useNavigate()
  const [displayName, setDisplayName] = useState(profile.displayName ?? "")
  const [isSaving, setIsSaving] = useState(false)
  const [dashboardFilters, setDashboardFilters] = useState<DashboardFilterPreferences>(
    profile.dashboardFilters,
  )
  const [isSavingFilters, setIsSavingFilters] = useState(false)
  const [activeTeamId, setActiveTeamId] = useState<number | null>(profile.activeTeamId)
  useEffect(() => { setActiveTeamId(profile.activeTeamId) }, [profile.activeTeamId])
  const [isSavingTeam, setIsSavingTeam] = useState(false)
  const [createTeamOpen, setCreateTeamOpen] = useState(false)
  const [editTeamOpen, setEditTeamOpen] = useState(false)
  const [deleteTeamOpen, setDeleteTeamOpen] = useState(false)
  const [isDeletingTeam, setIsDeletingTeam] = useState(false)
  const [newTeamName, setNewTeamName] = useState("")
  const [teamName, setTeamName] = useState("")
  const [memberEmail, setMemberEmail] = useState("")
  const {
    teams,
    members,
    isLoading: teamsLoading,
    isMembersLoading,
    error: teamsError,
    membersError,
    reloadTeams,
    reloadMembers,
    createTeam,
    updateTeamName,
    deleteTeam,
    addTeamMember,
    removeTeamMember,
    promoteTeamMember,
    demoteTeamAdmin,
  } = useTeams(user.id, activeTeamId)
  const activeTeam = teams.find((team) => team.id === activeTeamId) ?? teams[0] ?? null
  const canManageActiveTeam = activeTeam?.role === "admin" || isNotificationsOwner(user.id)
  const isOwner = isNotificationsOwner(user.id)

  useEffect(() => {
    if (teamsLoading) {
      return
    }

    if (teams.length === 0) {
      setActiveTeamId(null)
      setTeamName("")
      return
    }

    const nextActiveTeam = activeTeamId && teams.some((team) => team.id === activeTeamId)
      ? teams.find((team) => team.id === activeTeamId)!
      : teams[0]

    setActiveTeamId(nextActiveTeam.id)
  }, [activeTeamId, teams, teamsLoading])

  const saveProfile = async () => {
    setIsSaving(true)
    try {
      patchProfile(await updateProfile(user.id, displayName))
      toast.success("Profile saved")
    } catch {
      toast.error("Something went wrong. Try again.")
    } finally {
      setIsSaving(false)
    }
  }

  const deleteAssignments = async () => {
    try {
      await removeAll(user.id)
      if (!teamsError && !teamsLoading) {
        await purgeTeamAssignments(client, user.id, teams.filter((team) => team.role === "admin").map((team) => team.id))
      } else {
        await client.cancelQueries({ queryKey: workspaceKeys.root(user.id), predicate: (query) => query.queryKey[2] === "assignments" || query.queryKey[2] === "assignment" })
        await client.invalidateQueries({ queryKey: workspaceKeys.root(user.id), predicate: (query) => query.queryKey[2] === "assignments" || query.queryKey[2] === "assignment" })
      }
      toast.success("Assignment removal requested")
    } catch (error) {
      toast.error("Something went wrong. Try again.")
      throw error
    }
  }

  const saveDashboardFilters = async () => {
    setIsSavingFilters(true)
    try {
      const profile = await updateDashboardFilters(user.id, dashboardFilters)
      patchProfile(profile)
      setDashboardFilters(profile.dashboardFilters)
      toast.success("Dashboard preferences saved")
    } catch {
      toast.error("Something went wrong. Try again.")
    } finally {
      setIsSavingFilters(false)
    }
  }

  const changeActiveTeam = async (teamId: number) => {
    const previousTeamId = activeTeamId
    setActiveTeamId(teamId)
    setIsSavingTeam(true)

    try {
      const profile = await updateActiveTeamSelection(user.id, teamId)
      patchProfile(profile)
      setActiveTeamId(profile.activeTeamId)
      toast.success("Dashboard team saved")
    } catch (error) {
      setActiveTeamId(previousTeamId)
      toast.error(error instanceof Error ? error.message : "Could not update the dashboard team.")
    } finally {
      setIsSavingTeam(false)
    }
  }

  const handleWorkspaceSelection = (value: string) => {
    if (value === createTeamValue) {
      setCreateTeamOpen(true)
      return
    }

    void changeActiveTeam(Number(value))
  }

  const createNewTeam = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()

    const previousTeamId = activeTeamId
    let team: Awaited<ReturnType<typeof createTeam>>
    setIsSavingTeam(true)
    try {
      team = await createTeam(newTeamName)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not create team.")
      setIsSavingTeam(false)
      return
    }

    setNewTeamName("")
    setCreateTeamOpen(false)
    setActiveTeamId(team.id)
    try {
      const profile = await updateActiveTeamSelection(user.id, team.id)
      patchProfile(profile)
      setActiveTeamId(profile.activeTeamId)
      toast.success("Team created and selected")
    } catch {
      setActiveTeamId(previousTeamId)
      toast.error("Team created, but it could not be selected for the dashboard.")
    } finally {
      setIsSavingTeam(false)
    }
  }

  const saveTeamName = async () => {
    if (!activeTeam) {
      return
    }

    setIsSavingTeam(true)
    try {
      await updateTeamName(activeTeam.id, teamName)
      setEditTeamOpen(false)
      toast.success("Team updated")
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not update team.")
    } finally {
      setIsSavingTeam(false)
    }
  }

  const openEditTeam = () => {
    if (!activeTeam) {
      return
    }

    setTeamName(activeTeam.name)
    setEditTeamOpen(true)
  }

  const deleteActiveTeam = async () => {
    if (!activeTeam) {
      return
    }

    setIsDeletingTeam(true)
    try {
      const nextTeamId = await deleteTeam(activeTeam.id)
      setActiveTeamId(nextTeamId)
      setDeleteTeamOpen(false)
      toast.success("Workspace deleted")
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not delete the workspace.")
    } finally {
      setIsDeletingTeam(false)
    }
  }

  const addMember = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!activeTeam) {
      return
    }

    try {
      await addTeamMember(activeTeam.id, memberEmail)
      setMemberEmail("")
      toast.success("Member added")
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not add member.")
    }
  }

  const removeMember = async (memberUserId: string) => {
    if (!activeTeam) {
      return
    }

    try {
      await removeTeamMember(activeTeam.id, memberUserId)
      toast.success("Member removed")
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not remove member.")
      throw error
    }
  }

  return (
    <div className="min-h-screen bg-background">
      <Navbar
        user={user}
        onSignOut={onSignOut}
        activeTeamName={teamsLoading ? undefined : activeTeam?.name ?? null}
      />
      <main className="mx-auto grid max-w-4xl gap-6 px-4 py-6">
        <div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="mb-3"
            onClick={() => {
              if (state?.fromApp === true) navigate(-1)
              else navigate("/dashboard", { replace: true })
            }}
          >
            <ArrowLeft className="h-4 w-4" />
            Back
          </Button>
          <h1 className="text-3xl font-semibold tracking-normal">Settings</h1>
          <p className="mt-1 text-sm text-muted-foreground">Manage your profile and workspace preferences.</p>
        </div>

        <Card>
          <CardHeader>
            <CardTitle>Profile</CardTitle>
            <CardDescription>Your display name is stored with your Absolute Revision profile.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4">
            <div className="grid gap-2">
              <Label htmlFor="displayName">Display name</Label>
              <Input
                id="displayName"
                value={displayName}
                onChange={(event) => setDisplayName(event.target.value)}
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="email">Email</Label>
              <Input id="email" value={user.email} readOnly />
            </div>
            <dl className="grid gap-2">
              <dt className="text-sm font-medium">Account ID</dt>
              <dd className="font-mono text-sm text-muted-foreground">{user.id.slice(-6)}</dd>
            </dl>
            <Button className="w-fit" onClick={() => void saveProfile()} disabled={isSaving}>
              {isSaving ? "Saving..." : "Save profile"}
            </Button>
          </CardContent>
        </Card>

        <Card id="notifications">
          <CardHeader>
            <CardTitle>Notifications</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4">
            <NotificationPushSettings key={user.id} />
            {isNotificationsOwner(user.id) && (
              <>
                <Separator />
                <NotificationSoundSettings key={user.id} userId={user.id} />
              </>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Preferences</CardTitle>
            <CardDescription>Choose how the app appears and which assignments are shown when you open the dashboard.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-6">
            <div className="grid gap-2">
              <Label>Appearance</Label>
              <div className="flex flex-wrap items-center gap-3">
                <ThemeToggle />
                <span className="text-sm text-muted-foreground">
                  Shortcut: <kbd className="rounded border bg-muted px-1.5 py-0.5 font-mono text-xs text-foreground">Alt + T</kbd>
                </span>
              </div>
            </div>

            <div className="grid gap-4 rounded-md border p-4">
              <div>
                <p className="font-medium">Default dashboard filters</p>
                <p className="mt-1 text-sm text-muted-foreground">
                  These filters are applied whenever you open the dashboard. Combine options within each group, or select All to see every assignment.
                </p>
              </div>
              <div className="grid gap-4 sm:grid-cols-3">
                <div className="grid gap-2">
                  <Label>Assignment type</Label>
                  <MultiSelectFilter
                    value={dashboardFilters.types}
                    options={assignmentTypes}
                    allLabel="All Types"
                    pluralLabel="types"
                    ariaLabel="Default assignment type filter"
                    onValueChange={(types) => setDashboardFilters((current) => ({ ...current, types }))}
                  />
                </div>
                <div className="grid gap-2">
                  <Label>Priority</Label>
                  <MultiSelectFilter
                    value={dashboardFilters.priorities}
                    options={priorityOptions}
                    allLabel="All Priorities"
                    pluralLabel="priorities"
                    ariaLabel="Default priority filter"
                    onValueChange={(priorities) => setDashboardFilters((current) => ({ ...current, priorities }))}
                  />
                </div>
                <div className="grid gap-2">
                  <Label>Status</Label>
                  <MultiSelectFilter
                    value={dashboardFilters.statuses}
                    options={assignmentStatuses}
                    allLabel="All Statuses"
                    pluralLabel="statuses"
                    ariaLabel="Default status filter"
                    onValueChange={(statuses) => setDashboardFilters((current) => ({ ...current, statuses }))}
                  />
                </div>
              </div>
              <Button
                className="w-fit"
                onClick={() => void saveDashboardFilters()}
                disabled={isSavingFilters}
              >
                {isSavingFilters ? "Saving..." : "Save dashboard filters"}
              </Button>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                <UsersRound className="h-5 w-5" />
              </div>
              <div className="grid gap-1">
                <CardTitle>Teams & members</CardTitle>
                <CardDescription>
                  Select your active workspace and manage its access from one place.
                </CardDescription>
              </div>
            </div>
          </CardHeader>
          <CardContent className="grid gap-6">
            <section className="grid gap-4" aria-labelledby="active-workspace-heading">
              {teamsError && teams.length > 0 ? <StatePanel context="inline" tone="warning" title="Could not refresh teams" description="Showing the last available workspaces." primaryAction={{ label: "Try again", onClick: () => void reloadTeams() }} live="polite" /> : null}
              <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
                <div>
                  <h3 id="active-workspace-heading" className="font-medium">Active workspace</h3>
                  <p className="mt-1 text-sm text-muted-foreground">
                    This team's assignments are shown on your dashboard.
                  </p>
                </div>
                <div className="w-full sm:w-72">
                  <Select
                    value={activeTeam ? String(activeTeam.id) : ""}
                    onValueChange={handleWorkspaceSelection}
                    disabled={teamsLoading || isSavingTeam}
                  >
                    <SelectTrigger aria-label="Select active workspace">
                      <SelectValue placeholder={teamsLoading ? "Loading teams" : "Select team"} />
                    </SelectTrigger>
                    <SelectContent>
                      {teams.map((team) => (
                        <SelectItem key={team.id} value={String(team.id)}>
                          {team.name}
                        </SelectItem>
                      ))}
                      <SelectItem value={createTeamValue} className="mt-1 border-t text-primary">
                        <span className="flex items-center gap-2">
                          <Plus className="h-4 w-4" />
                          Create new team
                        </span>
                      </SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>

              {teamsError && teams.length === 0 ? (
                <StatePanel context="inline" tone="error" title="Could not load your teams" description="Workspace settings are temporarily unavailable." primaryAction={{ label: "Try again", onClick: () => void reloadTeams() }} live="assertive" />
              ) : activeTeam ? (
                <>
                <div className="grid gap-4 rounded-lg border bg-muted/30 p-4 sm:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-center">
                  <div className="min-w-0">
                    <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Team</p>
                    <p className="mt-1 truncate font-medium">{activeTeam.name}</p>
                  </div>
                  <div>
                    <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Members</p>
                    <p className="mt-1 font-medium">
                      {activeTeam.memberCount} {activeTeam.memberCount === 1 ? "person" : "people"}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Your access</p>
                    <Badge className="mt-1" variant={canManageActiveTeam ? "default" : "secondary"}>
                      {canManageActiveTeam ? "Administrator" : "Member"}
                    </Badge>
                  </div>
                  {canManageActiveTeam ? (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="justify-self-end"
                          aria-label={`Manage ${activeTeam.name}`}
                        >
                          <MoreHorizontal className="h-4 w-4" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem
                          onSelect={(event) => {
                            event.preventDefault()
                            openEditTeam()
                          }}
                        >
                          <Pencil className="h-4 w-4" />
                          Edit workspace
                        </DropdownMenuItem>
                        {isOwner ? (
                        <DropdownMenuItem
                          disabled={teams.length <= 1}
                          aria-describedby={teams.length <= 1 ? "delete-workspace-unavailable" : undefined}
                          className="text-destructive focus:bg-destructive/10 focus:text-destructive"
                          onSelect={(event) => {
                            event.preventDefault()
                            setDeleteTeamOpen(true)
                          }}
                        >
                          <Trash2 className="h-4 w-4" />
                          Delete workspace
                        </DropdownMenuItem>
                        ) : null}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  ) : (
                    <span className="hidden sm:block" />
                  )}
                </div>
                {canManageActiveTeam && teams.length <= 1 ? <p id="delete-workspace-unavailable" className="text-sm text-muted-foreground">Create another workspace before deleting your only workspace.</p> : null}
                </>
              ) : (
                <div className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
                  {teamsLoading ? "Loading your workspace..." : "Create a team to get started."}
                </div>
              )}
            </section>

            <Separator />

            {activeTeam && canManageActiveTeam ? <><SignupInvitations key={activeTeam.id} teamId={activeTeam.id} teamName={activeTeam.name} /><Separator /></> : null}

            <section className="grid gap-4" aria-labelledby="members-heading">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h3 id="members-heading" className="font-medium">Members</h3>
                  <p className="mt-1 text-sm text-muted-foreground">
                    People with access to {activeTeam?.name || "this workspace"}.
                  </p>
                </div>
                <Badge variant="outline">{members.length}</Badge>
              </div>

              {activeTeam && canManageActiveTeam ? (
                <form
                  className="grid gap-3 rounded-lg bg-muted/50 p-4 sm:grid-cols-[1fr_auto] sm:items-end"
                  onSubmit={addMember}
                >
                  <div className="grid gap-2">
                    <Label htmlFor="member-email">Existing user's email</Label>
                    <Input
                      id="member-email"
                      type="email"
                      value={memberEmail}
                      onChange={(event) => setMemberEmail(event.target.value)}
                      placeholder="member@example.com"
                    />
                  </div>
                  <Button type="submit">
                    <UserPlus className="h-4 w-4" />
                    Add member
                  </Button>
                </form>
              ) : null}

              {membersError ? (
                <StatePanel context="inline" tone="error" title="Could not load members" description={members.length > 0 ? "Showing the last available member list." : "The member list is temporarily unavailable."} primaryAction={{ label: "Try again", onClick: () => void reloadMembers() }} live="polite" />
              ) : isMembersLoading && members.length === 0 ? (
                <div className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
                  Loading members...
                </div>
              ) : members.length > 0 ? (
                <div className="overflow-hidden rounded-lg border">
                  {members.map((member) => (
                    <div
                      key={member.userId}
                      className="flex flex-col gap-3 border-b p-4 last:border-b-0 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <Avatar className="h-9 w-9 shrink-0">
                          <AvatarFallback className="text-xs">
                            {getMemberInitials(member.displayName, member.email)}
                          </AvatarFallback>
                        </Avatar>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="truncate font-medium">{member.displayName || member.email}</p>
                            {member.userId === user.id ? <Badge variant="outline">You</Badge> : null}
                          </div>
                          <p className="truncate text-sm text-muted-foreground">{member.email}</p>
                        </div>
                      </div>
                      <div className="flex items-center justify-between gap-2 sm:justify-end">
                        <Badge variant={member.role === "admin" ? "default" : "secondary"}>
                          {member.role === "admin" ? "Admin" : "Member"}
                        </Badge>
                        {isOwner && member.role !== "admin" ? (
                          <Button type="button" variant="ghost" size="sm" onClick={() => void promoteTeamMember(activeTeam!.id, member.userId).then(() => toast.success("Member promoted")).catch(() => toast.error("Could not promote this member."))}>Promote</Button>
                        ) : null}
                        {isOwner && member.role === "admin" && member.userId !== user.id ? (
                          <Button type="button" variant="ghost" size="sm" onClick={() => void demoteTeamAdmin(activeTeam!.id, member.userId).then(() => toast.success("Admin demoted")).catch(() => toast.error("Could not demote this admin."))}>Demote</Button>
                        ) : null}
                        {canManageActiveTeam && member.role !== "admin" ? (
                          <ConfirmDialog title="Remove team member?" description={`${member.displayName || member.email} will lose access to this workspace.`} confirmLabel="Remove" pendingLabel="Removing..." onConfirm={() => removeMember(member.userId)}>
                            <Button type="button" variant="ghost" size="sm" className="text-destructive hover:bg-destructive/10 hover:text-destructive"><UserMinus className="h-4 w-4" />Remove</Button>
                          </ConfirmDialog>
                        ) : null}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="grid justify-items-center gap-2 rounded-lg border border-dashed p-8 text-center">
                  <div className="flex h-10 w-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
                    <UsersRound className="h-5 w-5" />
                  </div>
                  <p className="text-sm font-medium">No members yet</p>
                  <p className="text-sm text-muted-foreground">Invite someone to collaborate in this workspace.</p>
                </div>
              )}
            </section>
          </CardContent>
        </Card>

        <Dialog
          open={createTeamOpen}
          onOpenChange={(open) => {
            if (isSavingTeam) return
            setCreateTeamOpen(open)
            if (!open) setNewTeamName("")
          }}
        >
          <DialogContent>
            <form className="grid gap-4" onSubmit={createNewTeam}>
              <DialogHeader>
                <DialogTitle>Create a new team</DialogTitle>
                <DialogDescription>
                  Start a separate workspace with its own assignments and members.
                </DialogDescription>
              </DialogHeader>
              <div className="grid gap-2">
                <Label htmlFor="new-team-name">Team name</Label>
                <Input
                  id="new-team-name"
                  value={newTeamName}
                  onChange={(event) => setNewTeamName(event.target.value)}
                  placeholder="e.g. July Dissertation Team"
                  autoFocus
                />
              </div>
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  disabled={isSavingTeam}
                  onClick={() => setCreateTeamOpen(false)}
                >
                  Cancel
                </Button>
                <Button type="submit" disabled={isSavingTeam}>
                  <Plus className="h-4 w-4" />
                  {isSavingTeam ? "Creating..." : "Create team"}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>

        <Dialog
          open={editTeamOpen}
          onOpenChange={(open) => {
            if (!isSavingTeam) setEditTeamOpen(open)
          }}
        >
          <DialogContent>
            <form
              className="grid gap-4"
              onSubmit={(event) => {
                event.preventDefault()
                void saveTeamName()
              }}
            >
              <DialogHeader>
                <DialogTitle>Edit workspace</DialogTitle>
                <DialogDescription>
                  Update the workspace name for every member.
                </DialogDescription>
              </DialogHeader>
              <div className="grid gap-2">
                <Label htmlFor="team-name">Team name</Label>
                <Input
                  id="team-name"
                  value={teamName}
                  onChange={(event) => setTeamName(event.target.value)}
                  autoFocus
                />
              </div>
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  disabled={isSavingTeam}
                  onClick={() => setEditTeamOpen(false)}
                >
                  Cancel
                </Button>
                <Button type="submit" disabled={isSavingTeam}>
                  {isSavingTeam ? "Saving..." : "Save changes"}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>

        <AlertDialog open={deleteTeamOpen} onOpenChange={setDeleteTeamOpen}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Delete {activeTeam?.name || "this workspace"}?</AlertDialogTitle>
              <AlertDialogDescription>
                This permanently removes the workspace, its assignments, and every member's access.
                This action cannot be undone.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel disabled={isDeletingTeam}>Cancel</AlertDialogCancel>
              <AlertDialogAction
                disabled={isDeletingTeam}
                className="bg-destructive text-white hover:bg-destructive/90"
                onClick={(event) => {
                  event.preventDefault()
                  void deleteActiveTeam()
                }}
              >
                {isDeletingTeam ? "Deleting..." : "Delete workspace"}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>

        <Card className="border-destructive/40">
          <CardHeader>
            <CardTitle>Danger zone</CardTitle>
            <CardDescription>Delete all assignments without deleting your account.</CardDescription>
          </CardHeader>
          <CardContent>
            <ConfirmDialog
              title="Delete all assignments?"
              description="This removes every assignment in your workspace. Your account will remain active."
              confirmLabel="Delete all"
              onConfirm={deleteAssignments}
            >
              <Button variant="destructive">
                <Trash2 className="h-4 w-4" />
                Delete all assignments
              </Button>
            </ConfirmDialog>
          </CardContent>
        </Card>
      </main>
    </div>
  )
}
