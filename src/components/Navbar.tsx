import { SubmissionsCount } from "@/components/SubmissionsCount"
import { canUseNotifications } from "@/api/notifications"
import { useNotificationsUnreadCount } from "@/hooks/useNotificationsUnreadCount"
import { useId, useRef, useState } from "react"
import { toast } from "sonner"
import { useTeams } from "@/hooks/useTeams"
import { useWorkspace } from "@/hooks/useWorkspace"
import { updateActiveTeamSelection } from "@/api/users"
import { Link, useNavigate } from "react-router-dom"
import { Bell, Inbox, LayoutDashboard, LogOut, Settings, UsersRound } from "lucide-react"

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { Button } from "@/components/ui/button"
import { StatusDot } from "@/components/ui/status-dot"
import { ThemeToggle } from "@/components/ThemeToggle"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import type { AuthUser } from "@/types"

import logoImage from "../../img/icon.png"

function initials(user: AuthUser) {
  const source = user.displayName || user.email
  return source
    .split(/[ .@_-]/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join("")
}

export function Navbar({
  user,
  onSignOut,
  activeTeamName,
  canViewSubmissions = false,
  newSubmissionsCount,
}: {
  user: AuthUser
  onSignOut: () => void | Promise<void>
  activeTeamName?: string | null
  canViewSubmissions?: boolean
  newSubmissionsCount?: number | null
}) {
  const { profile, updateProfile } = useWorkspace()
  const { teams, isLoading: teamsLoading, error: teamsError, reloadTeams } = useTeams(user.id)
  const [isSwitching, setIsSwitching] = useState(false)
  const teamSelectId = useId()
  const switching = useRef(false)
  const navigate = useNavigate()
  const selectedTeam = teams.find((team) => team.id === profile.activeTeamId) ?? teams[0]
  const notificationsEnabled = canUseNotifications(user.id)
  const unreadNotifications = useNotificationsUnreadCount(user.id, notificationsEnabled)
  const switchTeam = async (value: string) => {
    const teamId = Number(value)
    if (switching.current || teamId === selectedTeam?.id || !teams.some((team) => team.id === teamId)) return
    switching.current = true
    setIsSwitching(true)
    try {
      updateProfile(await updateActiveTeamSelection(user.id, teamId))
      navigate("/dashboard")
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not switch teams. Please try again.")
    } finally {
      switching.current = false
      setIsSwitching(false)
    }
  }
  return (
    <header className="sticky top-0 z-40 border-b bg-background/95 backdrop-blur">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4">
        <Link to="/dashboard" className="flex items-center gap-2 font-semibold" aria-label="Absolute Revision dashboard">
          <img src={logoImage} alt="" className="h-8 w-8 object-contain" />
          <span className="hidden sm:inline">Absolute Revision</span>
        </Link>

        <div className="flex items-center gap-2">
          <ThemeToggle compact />
          {notificationsEnabled ? (
            <Button asChild variant="ghost" size="icon" className="h-10 w-10" aria-label={unreadNotifications ? `Open notifications, ${unreadNotifications} unread` : "Open notifications"}>
              <Link to="/notifications">
                <span className="relative inline-flex" aria-hidden="true">
                  <Bell className="size-4" />
                  {unreadNotifications ? <StatusDot className="absolute -top-0.5 -right-0.5" /> : null}
                </span>
              </Link>
            </Button>
          ) : null}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" className="h-10 gap-2 px-2" aria-label="Open user menu">
                <Avatar className="h-8 w-8">
                  <AvatarImage src="" alt="" />
                  <AvatarFallback>{initials(user)}</AvatarFallback>
                </Avatar>
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-64">
              <DropdownMenuLabel className="px-2 py-1.5 text-sm font-normal">
                <span className="block font-medium">{user.displayName || "Signed in"}</span>
                <span className="block truncate text-xs text-muted-foreground">{user.email}</span>
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem asChild>
                <Link to="/dashboard">
                  <LayoutDashboard className="h-4 w-4" />
                  Dashboard
                </Link>
              </DropdownMenuItem>
              <DropdownMenuItem asChild>
                <Link to="/settings" state={{ fromApp: true }}>
                  <Settings className="h-4 w-4" />
                  Settings
                </Link>
              </DropdownMenuItem>
              {canViewSubmissions ? (
                <DropdownMenuItem asChild>
                  <Link to="/client-submissions"><Inbox className="h-4 w-4" />Client submissions<SubmissionsCount count={newSubmissionsCount} /></Link>
                </DropdownMenuItem>
              ) : null}
              <DropdownMenuSeparator />
              <div className="flex items-center gap-3 px-2 py-2">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
                  <UsersRound className="h-4 w-4" />
                </span>
                <div className="min-w-0 flex-1">
                  <label htmlFor={teamSelectId} className="block text-xs text-muted-foreground">Current team</label>
                  <select
                    id={teamSelectId}
                    value={selectedTeam?.id ?? ""}
                    disabled={teamsLoading || Boolean(teamsError) || isSwitching || teams.length < 2}
                    onChange={(event) => void switchTeam(event.target.value)}
                    onKeyDown={(event) => event.stopPropagation()}
                    aria-busy={isSwitching}
                    className="mt-1 h-8 w-full rounded-md border border-input bg-background px-2 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
                  >
                    {teams.length === 0 ? <option value="">{teamsLoading ? "Loading team..." : activeTeamName || "No team selected"}</option> : null}
                    {teams.map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}
                  </select>
                </div>
              </div>
              {teamsError ? (
                <DropdownMenuItem onSelect={(event) => { event.preventDefault(); void reloadTeams() }}>
                  Could not load teams. Try again
                </DropdownMenuItem>
              ) : null}
              <DropdownMenuSeparator />
              <DropdownMenuItem
                className="text-destructive focus:bg-destructive/10 focus:text-destructive"
                onClick={() => void onSignOut()}
              >
                <LogOut className="h-4 w-4" />
                Sign out
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
    </header>
  )
}
