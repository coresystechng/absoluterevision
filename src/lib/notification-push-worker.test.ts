import { installNotifboxWorker } from "@clnsdzy/notifbox/service-worker"
import { expect, it, vi } from "vitest"

it("displays a generic inbox push and focuses the existing inbox window on click", async () => {
  const focus = vi.fn().mockResolvedValue(undefined)
  const url = "https://app.example.test/notifications"
  const handlers = new Map<string, (event: unknown) => void>()
  const showNotification = vi.fn().mockResolvedValue(undefined)
  const openWindow = vi.fn()
  installNotifboxWorker({
    addEventListener: (name: string, handler: (event: unknown) => void) => handlers.set(name, handler),
    location: new URL(url),
    registration: { showNotification },
    clients: { matchAll: async () => [{ url, focus }], openWindow },
  } as unknown as ServiceWorkerGlobalScope, { fallbackPath: "/notifications" })

  const payload = { notifbox: 1, id: "event-1", title: "Absolute Revision", body: "You have a new notification.", path: "/notifications" }
  handlers.get("push")!({ data: { json: () => payload }, waitUntil: vi.fn() })
  expect(showNotification).toHaveBeenCalledWith(payload.title, {
    body: payload.body, tag: "notifbox:event-1", data: { notifbox: 1, id: "event-1", url },
  })

  const waitUntil = vi.fn()
  const close = vi.fn()
  handlers.get("notificationclick")!({ notification: { close, data: { notifbox: 1, url } }, waitUntil })
  await waitUntil.mock.calls[0][0]
  expect(close).toHaveBeenCalledOnce()
  expect(focus).toHaveBeenCalledOnce()
  expect(openWindow).not.toHaveBeenCalled()
})
