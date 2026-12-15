import { afterEach, expect, it, vi } from "vitest"
import worker, { ReminderClock } from "../../cloudflare/deadline-reminders/worker.js"

afterEach(() => vi.unstubAllGlobals())

it("keeps idle ticks off Neon and refreshes after an authenticated wake-up", async () => {
  type Storage = ConstructorParameters<typeof ReminderClock>[0]["storage"]
  let saved: Awaited<ReturnType<Storage["get"]>>
  const storage: Pick<Storage, "get" | "put"> = {
    async get() { return saved },
    async put(_key, value) { saved = value },
  }
  const abrev = vi.fn().mockImplementation(async () => Response.json({ nextCheckAt: Date.now() + 3_600_000 }))
  vi.stubGlobal("fetch", abrev)
  const env = {
    ABREV_ORIGIN: "https://app.example.test",
    DEADLINE_REMINDER_SECRET: "test-reminders-secret",
    REMINDER_CLOCK: { getByName: () => ({ fetch: (url: string): Promise<Response> => clock.fetch(new Request(url)) }) },
  }
  const clock: ReminderClock = new ReminderClock({ storage: {
    ...storage,
    transaction: async work => work(storage),
  } }, env)

  await worker.scheduled(null, env)
  await worker.scheduled(null, env)
  const url = "https://worker.example.test/refresh"
  expect((await worker.fetch(new Request(url, { method: "POST" }), env)).status).toBe(401)
  await worker.scheduled(null, env)
  expect(abrev).toHaveBeenCalledExactlyOnceWith(
    new URL("https://app.example.test/api/cron/submission-retention?task=deadline-reminders"),
    expect.objectContaining({ headers: { Authorization: "Bearer test-reminders-secret" }, redirect: "manual" }),
  )

  expect((await worker.fetch(new Request(url, {
    method: "POST", headers: { Authorization: "Bearer test-reminders-secret" },
  }), env)).status).toBe(204)
  await worker.scheduled(null, env)
  expect(abrev).toHaveBeenCalledTimes(2)
})
