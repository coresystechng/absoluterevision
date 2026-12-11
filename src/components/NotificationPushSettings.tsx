import { useEffect, useState } from "react"

import {
  disableNotificationPush,
  enableNotificationPush,
  getNotificationPushSettings,
  supportsNotificationPush,
} from "@/api/notification-push"
import { Button } from "@/components/ui/button"

export function NotificationPushSettings() {
  const [settings, setSettings] = useState<Awaited<ReturnType<typeof getNotificationPushSettings>>>(null)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [unsupported, setUnsupported] = useState(false)

  useEffect(() => {
    if (!supportsNotificationPush()) {
      setUnsupported(true)
      return
    }
    let active = true
    void getNotificationPushSettings().then((result) => {
      if (active) setSettings(result)
    }).catch((cause) => {
      if (active) setError(cause instanceof Error ? cause.message : "Could not check browser notification settings.")
    })
    return () => { active = false }
  }, [])

  const toggle = async () => {
    if (!settings || saving) return
    setSaving(true)
    setError(null)
    try {
      if (settings.subscription) {
        await disableNotificationPush(settings.subscription)
        setSettings(settings.publicKey ? { ...settings, subscription: null } : null)
      } else {
        const subscription = await enableNotificationPush(settings)
        setSettings({ ...settings, subscription })
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update browser notification settings.")
    } finally {
      setSaving(false)
    }
  }

  if (unsupported) return <p className="text-sm text-muted-foreground">To enable browser notifications, open this page in a browser that supports Web Push.</p>
  if (!settings && !error) return null
  return (
    <div className="grid gap-2">
      {settings ? (
        <Button className="justify-self-start" type="button" variant="outline" size="sm" onClick={() => void toggle()} disabled={saving}>
          {settings.subscription ? "Turn off browser notifications" : "Turn on browser notifications"}
        </Button>
      ) : null}
      {error ? <p className="text-sm text-muted-foreground" role="status">{error}</p> : null}
    </div>
  )
}
