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
  const [loading, setLoading] = useState(true)
  const [unsupported, setUnsupported] = useState(false)

  useEffect(() => {
    if (!supportsNotificationPush()) {
      setUnsupported(true)
      setLoading(false)
      return
    }
    let active = true
    void getNotificationPushSettings().then((result) => {
      if (active) setSettings(result)
    }).catch((cause) => {
      if (active) setError(cause instanceof Error ? cause.message : "Could not check browser notification settings.")
    }).finally(() => {
      if (active) setLoading(false)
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

  return (
    <div className="grid gap-3" aria-busy={loading}>
      <div className="grid gap-1">
        <p className="text-sm font-medium">Browser push</p>
        <p className="text-sm text-muted-foreground">
          {unsupported ? "This browser does not support Web Push." : "Receive notifications on this device even when the app is closed."}
        </p>
      </div>
      {loading && <p className="text-sm text-muted-foreground" role="status">Checking browser notifications…</p>}
      {!loading && !unsupported && !settings && !error && (
        <p className="text-sm text-muted-foreground">Browser push is currently unavailable.</p>
      )}
      {settings ? (
        <Button className="justify-self-start" type="button" variant="outline" size="sm" onClick={() => void toggle()} disabled={saving}>
          {settings.subscription ? "Turn off browser notifications" : "Turn on browser notifications"}
        </Button>
      ) : null}
      {error ? <p className="text-sm text-muted-foreground" role="status">{error}</p> : null}
    </div>
  )
}
