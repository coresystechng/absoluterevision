export async function refreshDeadlineReminderClock() {
  const origin = process.env.DEADLINE_REMINDER_WORKER_ORIGIN
  const secret = process.env.DEADLINE_REMINDER_SECRET
  if (!origin || !secret || process.env.VERCEL_ENV === "preview") return

  try {
    const url = new URL(origin)
    if (url.protocol !== "https:" || url.origin !== origin) throw new Error("Invalid reminder Worker origin.")
    const response = await fetch(new URL("/refresh", url), {
      method: "POST", headers: { Authorization: `Bearer ${secret}` },
      redirect: "error", signal: AbortSignal.timeout(1800),
    })
    if (!response.ok) throw new Error("Reminder Worker rejected the refresh.")
  } catch {
    console.error("deadline_reminder_clock_refresh_failed")
  }
}
