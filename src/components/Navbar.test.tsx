import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter } from "react-router-dom"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { Navbar } from "@/components/Navbar"
import { ThemeProvider } from "@/hooks/useTheme"

const updateProfile = vi.fn()
const saveTeam = vi.hoisted(() => vi.fn())
const unreadCount = vi.hoisted(() => vi.fn<() => number | null>())
vi.mock("@/api/notifications", () => ({ canUseNotifications: (userId: string) => userId === "owner" }))
vi.mock("@/hooks/useNotificationsUnreadCount", () => ({ useNotificationsUnreadCount: unreadCount }))
vi.mock("@/api/users", () => ({ updateActiveTeamSelection: saveTeam }))
vi.mock("@/hooks/useWorkspace", () => ({ useWorkspace: () => ({ profile: { activeTeamId: 1 }, updateProfile }) }))
vi.mock("@/hooks/useTeams", () => ({ useTeams: () => ({ teams: [{ id: 1, name: "Design" }, { id: 2, name: "Engineering" }], isLoading: false }) }))
vi.mock("sonner", () => ({ toast: { error: vi.fn() } }))

describe("Navbar", () => {
  beforeEach(() => { vi.clearAllMocks() })
  it("shows an unread dot and exposes the count through the bell's label", () => {
    unreadCount.mockReturnValue(12)
    const navbar = () => <ThemeProvider><MemoryRouter><Navbar user={{ id: "owner", email: "owner@example.com", displayName: "Owner" }} onSignOut={() => undefined} /></MemoryRouter></ThemeProvider>
    const { rerender } = render(navbar())

    const bell = screen.getByRole("link", { name: "Open notifications, 12 unread" })
    expect(bell).toHaveAttribute("href", "/notifications")
    const dot = bell.querySelector(".bg-destructive")
    expect(dot).toBeVisible()
    expect(dot).toHaveAttribute("aria-hidden", "true")
    expect(bell.textContent).toBe("")

    unreadCount.mockReturnValue(0)
    rerender(navbar())
    expect(screen.getByRole("link", { name: "Open notifications" }).querySelector(".bg-destructive")).toBeNull()
  })
  it("saves the selected team from the profile menu", async () => {
    const user = userEvent.setup()
    const profile = { activeTeamId: 2 }
    saveTeam.mockResolvedValue(profile)
    render(<ThemeProvider><MemoryRouter><Navbar user={{ id: "u", email: "u@example.com", displayName: "User" }} onSignOut={() => undefined} /></MemoryRouter></ThemeProvider>)
    await user.click(screen.getByRole("button", { name: "Open user menu" }))
    expect(screen.getByRole("combobox", { name: "Current team" })).toHaveValue("1")
    await user.selectOptions(screen.getByRole("combobox", { name: "Current team" }), "2")
    expect(saveTeam).toHaveBeenCalledWith("u", 2)
    expect(updateProfile).toHaveBeenCalledWith(profile)
  })
  it("keeps the current team when saving fails", async () => {
    const { toast } = await import("sonner")
    const user = userEvent.setup()
    saveTeam.mockRejectedValue(new Error("Unable to save"))
    render(<ThemeProvider><MemoryRouter><Navbar user={{ id: "u", email: "u@example.com", displayName: "User" }} onSignOut={() => undefined} /></MemoryRouter></ThemeProvider>)
    await user.click(screen.getByRole("button", { name: "Open user menu" }))
    await user.selectOptions(screen.getByRole("combobox", { name: "Current team" }), "2")
    expect(updateProfile).not.toHaveBeenCalled()
    expect(toast.error).toHaveBeenCalledWith("Unable to save")
    expect(screen.getByRole("combobox", { name: "Current team" })).toHaveValue("1")
  })
  it("exposes and cycles the compact theme control", async () => {
    window.localStorage.setItem("absolute-revision-theme", "light")
    const user = userEvent.setup()
    render(<ThemeProvider><MemoryRouter><Navbar user={{ id: "u", email: "u@example.com", displayName: "User" }} onSignOut={() => undefined} /></MemoryRouter></ThemeProvider>)
    const toggle = screen.getByRole("button", { name: "Theme: light. Switch to Dark" })
    await user.click(toggle)
    expect(screen.getByRole("button", { name: "Theme: dark. Switch to System" })).toBeVisible()
  })
})
