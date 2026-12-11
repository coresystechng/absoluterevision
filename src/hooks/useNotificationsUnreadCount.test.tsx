import { act, renderHook, waitFor } from "@testing-library/react"
import { expect, it, vi } from "vitest"
import { notificationsChangedEvent } from "@/api/notifications"
import { useNotificationsUnreadCount } from "./useNotificationsUnreadCount"

const { getUnreadCount, isEnabled, play } = vi.hoisted(() => ({
  getUnreadCount: vi.fn(),
  isEnabled: vi.fn(),
  play: vi.fn(async () => undefined),
}))

vi.mock("@/api/notifications", () => ({
  canUseNotifications: () => true,
  createNotificationsClient: () => ({ getUnreadCount }),
  notificationsChangedEvent: "absolute-revision:notifications-changed",
}))
vi.mock("@/lib/notification-sound", () => ({
  getNotificationSoundChoice: () => "two-tone-1",
  isNotificationSoundEnabled: isEnabled,
  playNotificationSound: play,
}))

it("plays sound only for increases after the first count in the active tab and when opted in", async () => {
  const hasFocus = vi.spyOn(document, "hasFocus").mockReturnValue(true)
  const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible")
  try {
    isEnabled.mockReturnValue(true)
    getUnreadCount.mockResolvedValue(4)
    const { result } = renderHook(() => useNotificationsUnreadCount("owner"))
    await waitFor(() => expect(result.current).toBe(4))
    expect(play).not.toHaveBeenCalled()

    const refresh = async (count: number) => {
      getUnreadCount.mockResolvedValue(count)
      await act(async () => { window.dispatchEvent(new Event(notificationsChangedEvent)) })
      expect(result.current).toBe(count)
    }
    await refresh(5)
    expect(play).toHaveBeenCalledTimes(1)
    expect(play).toHaveBeenCalledWith("two-tone-1")
    await refresh(5)
    await refresh(3)
    isEnabled.mockReturnValue(false)
    await refresh(4)
    isEnabled.mockReturnValue(true)
    hasFocus.mockReturnValue(false)
    await refresh(5)
    expect(play).toHaveBeenCalledTimes(1)
  } finally {
    hasFocus.mockRestore()
    visibility.mockRestore()
  }
})
