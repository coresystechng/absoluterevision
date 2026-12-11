import { bearerFetch, notificationsOwnerUserId } from "@/api/notifications"

type PushSettings = {
  manager: PushManager
  subscription: PushSubscription | null
  publicKey: string | null
}

export function supportsNotificationPush() {
  return typeof Notification !== "undefined" && typeof PushManager !== "undefined"
    && typeof navigator !== "undefined" && "serviceWorker" in navigator
}

async function pushManager() {
  const registration = await navigator.serviceWorker.getRegistration()
  return registration?.active ? registration.pushManager : null
}

export async function getNotificationPushSettings(): Promise<PushSettings | null> {
  const response = await bearerFetch("/api/notifications?view=push-config")
  if (!response.ok) throw new Error("Could not check browser notification settings.")
  const config = await response.json()
  const publicKey = config.enabled && typeof config.publicKey === "string" ? config.publicKey : null
  if (config.enabled && !publicKey) {
    throw new Error("Browser notifications are temporarily unavailable.")
  }
  const manager = await pushManager()
  if (!manager) {
    if (publicKey) throw new Error("Reload the page to finish setting up browser notifications.")
    return null
  }
  const subscription = await manager.getSubscription()
  return publicKey || subscription ? { publicKey, manager, subscription } : null
}

async function saveDevice(body: { action: "subscribe"; subscription: PushSubscriptionJSON } | { action: "unsubscribe"; endpoint: string }, signal?: AbortSignal) {
  const response = await bearerFetch("/api/notifications?view=push-subscription", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  })
  if (!response.ok) throw new Error("Could not update browser notification settings.")
}

function applicationServerKey(value: string) {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - value.length % 4) % 4)
  return Uint8Array.from(atob(padded), (character) => character.charCodeAt(0))
}

export async function enableNotificationPush(settings: PushSettings) {
  if (!settings.publicKey) throw new Error("Browser notifications are temporarily unavailable.")
  const permission = Notification.permission === "default" ? await Notification.requestPermission() : Notification.permission
  if (permission !== "granted") throw new Error("Allow notifications in your browser settings to turn them on.")

  const existing = await settings.manager.getSubscription()
  const subscription = existing ?? await settings.manager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: applicationServerKey(settings.publicKey),
  })
  try {
    await saveDevice({ action: "subscribe", subscription: subscription.toJSON() })
    return subscription
  } catch (error) {
    if (!existing) await subscription.unsubscribe().catch(() => undefined)
    throw error
  }
}

export async function disableNotificationPush(subscription: PushSubscription, signal?: AbortSignal) {
  await saveDevice({ action: "unsubscribe", endpoint: subscription.endpoint }, signal)
  await subscription.unsubscribe()
}

export async function disconnectNotificationPush() {
  if (!supportsNotificationPush()) return
  const subscription = await (await pushManager())?.getSubscription()
  if (subscription) {
    try {
      await disableNotificationPush(subscription, AbortSignal.timeout(3000))
    } catch {
      await subscription.unsubscribe()
    }
  }
}

export function requestNotificationPushFlush(assignmentId: number) {
  if (!notificationsOwnerUserId()) return
  void bearerFetch("/api/notifications?view=push-flush", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ assignmentId }),
  }).catch(() => undefined)
}
