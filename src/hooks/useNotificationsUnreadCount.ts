import { useEffect, useState } from "react"

import { createNotificationsClient, canUseNotifications, notificationsChangedEvent } from "@/api/notifications"
import { getNotificationSoundChoice, isNotificationSoundEnabled, playNotificationSound } from "@/lib/notification-sound"

export function useNotificationsUnreadCount(userId: string, enabled = canUseNotifications(userId)) {
  const [result, setResult] = useState<{ userId: string; count: number } | null>(null)

  useEffect(() => {
    if (!enabled || !canUseNotifications(userId)) {
      setResult(null)
      return
    }

    let active = true
    let loading = false
    let refreshPending = false
    let previousCount: number | null = null
    const refresh = async () => {
      if (!active || document.visibilityState === "hidden") return
      if (loading) {
        refreshPending = true
        return
      }
      loading = true
      try {
        const count = await createNotificationsClient().getUnreadCount()
        if (active) {
          if (previousCount !== null && count > previousCount && document.visibilityState === "visible"
            && document.hasFocus() && isNotificationSoundEnabled(userId)) {
            void playNotificationSound(getNotificationSoundChoice(userId)).catch(() => undefined)
          }
          previousCount = count
          setResult({ userId, count })
        }
      } catch {
        // Never keep another account's count visible after a failed refresh.
        if (active) setResult(null)
      } finally {
        loading = false
        if (refreshPending) {
          refreshPending = false
          void refresh()
        }
      }
    }

    void refresh()
    const interval = window.setInterval(() => void refresh(), 60_000)
    const onVisible = () => void refresh()
    window.addEventListener("focus", onVisible)
    document.addEventListener("visibilitychange", onVisible)
    window.addEventListener(notificationsChangedEvent, onVisible)
    return () => {
      active = false
      window.clearInterval(interval)
      window.removeEventListener("focus", onVisible)
      document.removeEventListener("visibilitychange", onVisible)
      window.removeEventListener(notificationsChangedEvent, onVisible)
    }
  }, [enabled, userId])

  return enabled && result?.userId === userId ? result.count : null
}
