import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const request = vi.hoisted(() => vi.fn())
vi.mock("@/api/notifications", () => ({ bearerFetch: request, notificationsOwnerUserId: () => "owner" }))

import {
  disableNotificationPush,
  enableNotificationPush,
  getNotificationPushSettings,
  requestNotificationPushFlush,
} from "./notification-push"

const endpoint = "https://push.example.test/device"
const device = { endpoint, keys: { p256dh: "device-key", auth: "device-auth" } }
const subscription = { endpoint, toJSON: () => device, unsubscribe: vi.fn() }
const manager = { getSubscription: vi.fn(), subscribe: vi.fn() }
const permission = vi.fn()
const config = { enabled: true, publicKey: "BA" }

beforeEach(() => {
  vi.stubGlobal("navigator", {
    serviceWorker: { getRegistration: async () => ({ active: {}, pushManager: manager }) },
  })
  vi.stubGlobal("Notification", { permission: "default", requestPermission: permission })
  permission.mockReset().mockResolvedValue("granted")
  manager.getSubscription.mockReset().mockResolvedValue(null)
  manager.subscribe.mockReset().mockResolvedValue(subscription)
  subscription.unsubscribe.mockReset().mockResolvedValue(true)
  request.mockReset().mockResolvedValueOnce(Response.json(config)).mockResolvedValue(new Response(null, { status: 204 }))
})

afterEach(() => { vi.unstubAllGlobals() })

describe("browser notification subscriptions", () => {
  it("prompts and registers only after opt-in", async () => {
    const settings = (await getNotificationPushSettings())!
    expect(permission).not.toHaveBeenCalled()
    expect(manager.subscribe).not.toHaveBeenCalled()

    await expect(enableNotificationPush(settings)).resolves.toBe(subscription)
    expect(permission).toHaveBeenCalledOnce()
    expect(manager.subscribe).toHaveBeenCalledWith({ userVisibleOnly: true, applicationServerKey: Uint8Array.of(4) })
    expect(request).toHaveBeenLastCalledWith("/api/notifications?view=push-subscription", expect.objectContaining({
      method: "POST",
      body: JSON.stringify({ action: "subscribe", subscription: device }),
    }))
  })

  it("releases a newly created subscription if registration fails", async () => {
    const settings = (await getNotificationPushSettings())!
    request.mockResolvedValueOnce(new Response(null, { status: 503 }))
    await expect(enableNotificationPush(settings)).rejects.toThrow("Could not update browser notification settings.")
    expect(subscription.unsubscribe).toHaveBeenCalledOnce()
  })

  it("keeps opt-out available for an existing subscription after the sender is disabled", async () => {
    request.mockReset().mockResolvedValueOnce(Response.json({ enabled: false }))
      .mockResolvedValue(new Response(null, { status: 204 }))
    manager.getSubscription.mockResolvedValue(subscription)
    const settings = (await getNotificationPushSettings())!
    expect(settings.publicKey).toBeNull()
    await disableNotificationPush(settings.subscription!)
    expect(request).toHaveBeenLastCalledWith("/api/notifications?view=push-subscription", expect.objectContaining({
      method: "POST",
      body: JSON.stringify({ action: "unsubscribe", endpoint }),
    }))
    expect(subscription.unsubscribe).toHaveBeenCalledOnce()
  })

  it("requests an assignment-scoped drain", () => {
    requestNotificationPushFlush(42)
    expect(request).toHaveBeenCalledWith("/api/notifications?view=push-flush", expect.objectContaining({
      method: "POST",
      body: JSON.stringify({ assignmentId: 42 }),
    }))
  })
})
