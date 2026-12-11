// Sound assets by Kenney (CC0), distributed by https://www.soundcn.xyz/.
export const notificationSounds = [
  { id: "notification-pop", label: "Notification Pop" },
  { id: "confirmation-003", label: "Gentle Ping" },
  { id: "confirmation-001", label: "Crisp Ding" },
  { id: "two-tone-1", label: "Two-Tone Chime" },
  { id: "success-chime", label: "Success Chime" },
] as const

type NotificationSoundId = (typeof notificationSounds)[number]["id"]

const defaultSound = notificationSounds[0].id
let notificationAudio: HTMLAudioElement | undefined

function preferenceKey(userId: string) {
  return `absolute-revision:notification-sound:${userId}`
}

function choiceKey(userId: string) {
  return `absolute-revision:notification-sound-choice:${userId}`
}

export function isNotificationSoundEnabled(userId: string) {
  try {
    return window.localStorage.getItem(preferenceKey(userId)) === "on"
  } catch {
    return false
  }
}

export function setNotificationSoundEnabled(userId: string, enabled: boolean) {
  window.localStorage.setItem(preferenceKey(userId), enabled ? "on" : "off")
}

export function getNotificationSoundChoice(userId: string): NotificationSoundId {
  try {
    const choice = window.localStorage.getItem(choiceKey(userId))
    return notificationSounds.find(({ id }) => id === choice)?.id ?? defaultSound
  } catch {
    return defaultSound
  }
}

export function setNotificationSoundChoice(userId: string, sound: NotificationSoundId) {
  window.localStorage.setItem(choiceKey(userId), sound)
}

export async function playNotificationSound(sound: NotificationSoundId) {
  const audio = notificationAudio ??= new Audio()
  const source = `/${sound}.mp3`
  if (audio.getAttribute("src") !== source) {
    audio.src = source
  } else {
    audio.currentTime = 0
  }
  audio.volume = 0.35
  await audio.play()
}
