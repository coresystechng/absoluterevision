// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest"

import { uploadAssignmentFile } from "@/api/assignment-files"
import { notificationsChangedEvent } from "@/api/notifications"

vi.mock("@/lib/auth", () => ({
  getNeonAuthClient: () => ({
    getSession: async () => ({ data: { session: { token: "test-token" } } }),
  }),
}))

afterEach(() => vi.unstubAllGlobals())

describe("uploadAssignmentFile", () => {
  it.each([
    { size: 32, path: "/api/assignment-files/upload?" },
    { size: 4 * 1024 * 1024, path: "/api/assignment-files/upload-session/finish?" },
  ])("refreshes the inbox after a successful $path request", async ({ size, path }) => {
    const listener = vi.fn()
    window.addEventListener(notificationsChangedEvent, listener, { once: true })
    const savedFile = { id: 21, assignmentId: 42, status: "ready" }
    const fetchMock = vi.fn(async (url: string) => {
      expect(listener).not.toHaveBeenCalled()
      return url.includes("/upload-session/start?")
        ? Response.json({ sessionId: "upload-session", offset: 3 * 1024 * 1024 })
        : Response.json({ file: savedFile })
    })
    vi.stubGlobal("fetch", fetchMock)

    await expect(uploadAssignmentFile("owner", {
      assignmentId: 42,
      actorName: "Owner",
      file: new File([new Uint8Array(size)], "revision.pdf"),
      category: "draft",
    })).resolves.toEqual(savedFile)
    expect(fetchMock.mock.lastCall?.[0]).toContain(path)
    expect(listener).toHaveBeenCalledOnce()
  })
})
