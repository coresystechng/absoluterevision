type Clock = { nextCheckAt: number; revision: number }
type ClockStorage = {
  get(key: "clock"): Promise<Clock | undefined>
  put(key: "clock", value: Clock): Promise<void>
}
type Environment = {
  ABREV_ORIGIN: string
  DEADLINE_REMINDER_SECRET: string
  REMINDER_CLOCK: { getByName(name: string): { fetch(url: string): Promise<Response> } }
}

const idleCheckMs = 15 * 60 * 1000
const initialClock: Clock = { nextCheckAt: 0, revision: 0 }

function authorized(header: string | null, secret: string) {
  const expected = `Bearer ${secret}`
  if (!secret || !header || header.length !== expected.length) return false
  let difference = 0
  for (let i = 0; i < expected.length; i++) difference |= expected.charCodeAt(i) ^ header.charCodeAt(i)
  return difference === 0
}

export class ReminderClock {
  constructor(
    private state: { storage: ClockStorage & { transaction<T>(work: (tx: ClockStorage) => Promise<T>): Promise<T> } },
    private env: Environment,
  ) {}

  async fetch(request: Request) {
    const { storage } = this.state
    if (new URL(request.url).pathname === "/refresh") {
      await storage.transaction(async tx => {
        const clock = await tx.get("clock") ?? initialClock
        await tx.put("clock", { nextCheckAt: 0, revision: clock.revision + 1 })
      })
      return new Response(null, { status: 204 })
    }

    const clock = await storage.get("clock") ?? initialClock
    if (Date.now() < clock.nextCheckAt) return new Response(null, { status: 204 })

    const origin = new URL(this.env.ABREV_ORIGIN)
    if (origin.protocol !== "https:" || origin.origin !== this.env.ABREV_ORIGIN || !this.env.DEADLINE_REMINDER_SECRET) {
      throw new Error("Configure the production AbRev HTTPS origin and deadline reminder secret.")
    }
    const url = new URL("/api/cron/submission-retention?task=deadline-reminders", origin)
    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${this.env.DEADLINE_REMINDER_SECRET}` },
      redirect: "manual",
      signal: AbortSignal.timeout(55_000),
    })
    if (!response.ok) return new Response(null, { status: response.status })
    const { nextCheckAt } = await response.json() as { nextCheckAt: number | null }
    const fallback = Date.now() + idleCheckMs
    const next = typeof nextCheckAt === "number" && Number.isFinite(nextCheckAt) ? Math.min(nextCheckAt, fallback) : fallback
    await storage.transaction(async tx => {
      const latest = await tx.get("clock") ?? initialClock
      if (latest.revision === clock.revision) await tx.put("clock", { ...latest, nextCheckAt: next })
    })
    return new Response(null, { status: 204 })
  }
}

export default {
  async scheduled(_event: unknown, env: Environment) {
    const response = await env.REMINDER_CLOCK.getByName("production").fetch("https://clock.internal/tick")
    if (!response.ok) throw new Error(`AbRev deadline reminder check returned HTTP ${response.status}.`)
  },
  async fetch(request: Request, env: Environment) {
    if (request.method !== "POST" || new URL(request.url).pathname !== "/refresh") return new Response(null, { status: 404 })
    if (!authorized(request.headers.get("authorization"), env.DEADLINE_REMINDER_SECRET)) return new Response(null, { status: 401 })
    return env.REMINDER_CLOCK.getByName("production").fetch("https://clock.internal/refresh")
  },
}
