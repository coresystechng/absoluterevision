import { useId, useState } from "react"
import { Volume2 } from "lucide-react"
import { Switch } from "radix-ui"

import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import {
  getNotificationSoundChoice,
  isNotificationSoundEnabled,
  notificationSounds,
  playNotificationSound,
  setNotificationSoundChoice,
  setNotificationSoundEnabled,
} from "@/lib/notification-sound"

export function NotificationSoundSettings({ userId }: { userId: string }) {
  const id = useId()
  const choiceId = `${id}-choice`
  const [enabled, setEnabled] = useState(() => isNotificationSoundEnabled(userId))
  const [choice, setChoice] = useState(() => getNotificationSoundChoice(userId))
  const [error, setError] = useState<string | null>(null)

  const preview = async () => {
    setError(null)
    try {
      await playNotificationSound(choice)
    } catch (cause) {
      if (cause instanceof DOMException && cause.name === "AbortError") return
      setError("This browser could not play the notification sound.")
    }
  }

  const choose = (value: string) => {
    const sound = notificationSounds.find(({ id }) => id === value)
    if (!sound) return
    try {
      setNotificationSoundChoice(userId, sound.id)
      setChoice(sound.id)
      setError(null)
    } catch {
      setError("Could not save the sound choice in this browser.")
    }
  }

  const toggle = (checked: boolean) => {
    try {
      setNotificationSoundEnabled(userId, checked)
      setEnabled(checked)
      setError(null)
      if (checked) void preview()
    } catch {
      setError("Could not save the sound preference in this browser.")
    }
  }

  return (
    <div className="grid gap-3">
      <div className="flex items-start justify-between gap-4">
        <div className="grid gap-1">
          <Label htmlFor={id} className="leading-normal">Notification sound</Label>
          <p id={`${id}-description`} className="text-sm text-muted-foreground">
            Play a sound for new inbox notifications while you’re using the app in this browser.
          </p>
        </div>
        <Switch.Root
          id={id}
          aria-describedby={`${id}-description`}
          className="mt-0.5 inline-flex h-6 w-11 shrink-0 items-center rounded-full border border-border bg-muted p-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 data-[state=checked]:border-primary data-[state=checked]:bg-primary"
          checked={enabled}
          onCheckedChange={toggle}
        >
          <Switch.Thumb className="block h-4 w-4 rounded-full bg-card shadow-sm data-[state=checked]:translate-x-5 motion-safe:transition-transform" />
        </Switch.Root>
      </div>
      <div className="grid gap-2">
        <Label htmlFor={choiceId}>Sound</Label>
        <div className="flex flex-wrap items-center gap-2">
          <select
            id={choiceId}
            value={choice}
            onChange={(event) => choose(event.currentTarget.value)}
            className="h-10 w-full rounded-md border border-input bg-surface-inset px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 sm:w-56"
          >
            {notificationSounds.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
          </select>
          <Button type="button" variant="outline" onClick={() => void preview()}>
            <Volume2 aria-hidden="true" />
            Preview sound
          </Button>
        </div>
      </div>
      {error && <p role="status" className="text-sm text-muted-foreground">{error}</p>}
    </div>
  )
}
