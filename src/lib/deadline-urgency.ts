const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

export type DeadlineUrgency = {
  label: string
  closeness: number
}

function plural(count: number, singular: string) {
  return `${count} ${singular}${count === 1 ? "" : "s"}`
}

function calendarDayDiff(now: Date, due: Date) {
  const startNow = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())
  const startDue = Date.UTC(due.getFullYear(), due.getMonth(), due.getDate())
  return Math.round((startDue - startNow) / DAY)
}

function upcomingLabel(diff: number, dayDiff: number) {
  if (diff < HOUR) {
    const minutes = Math.max(1, Math.round(diff / MINUTE))
    return minutes === 1 ? "Due in a minute" : `Due in ${minutes} minutes`
  }
  if (diff < 12 * HOUR) {
    const hours = Math.max(1, Math.round(diff / HOUR))
    return hours === 1 ? "Due in an hour" : `Due in ${hours} hours`
  }
  if (dayDiff <= 0) return "Due today"
  if (dayDiff === 1) return "Due tomorrow"
  if (dayDiff === 7) return "Due in a week"
  if (dayDiff === 14) return "Due in 2 weeks"
  if (dayDiff < 14) return `Due in ${dayDiff} days`
  if (dayDiff < 60) {
    const weeks = Math.max(2, Math.round(dayDiff / 7))
    return `Due in ${weeks} weeks`
  }
  const months = Math.max(2, Math.round(dayDiff / 30))
  return `Due in ${months} months`
}

function overdueLabel(diff: number, dayDiff: number) {
  const late = -diff
  if (late < MINUTE) return "Overdue"
  if (late < HOUR) {
    const minutes = Math.max(1, Math.floor(late / MINUTE))
    return minutes === 1 ? "Overdue by a minute" : `Overdue by ${plural(minutes, "minute")}`
  }
  if (late < DAY) {
    const hours = Math.max(1, Math.floor(late / HOUR))
    return hours === 1 ? "Overdue by an hour" : `Overdue by ${plural(hours, "hour")}`
  }
  const days = Math.max(1, -dayDiff)
  return days === 1 ? "Overdue by a day" : `Overdue by ${plural(days, "day")}`
}

export function getDeadlineUrgency(
  dueDate: string,
  dueTime?: string | null,
  now = new Date(),
): DeadlineUrgency {
  const due = new Date(`${dueDate}T${dueTime ?? "00:00"}`)
  if (Number.isNaN(due.getTime())) return { label: "No deadline", closeness: 0 }

  const diff = due.getTime() - now.getTime()
  const dayDiff = calendarDayDiff(now, due)
  const label = diff <= 0 ? overdueLabel(diff, dayDiff) : upcomingLabel(diff, dayDiff)
  const closeness = diff <= 0 ? 1 : Math.max(0, Math.min(1, 1 - diff / (14 * DAY)))
  return { label, closeness }
}

export function deadlineUrgencyStyle(closeness: number) {
  const near = Math.round(Math.min(1, Math.max(0, closeness)) * 100)
  return {
    color: `color-mix(in srgb, var(--danger-foreground) ${near}%, var(--warning-foreground))`,
    backgroundColor: `color-mix(in srgb, var(--danger-background) ${near}%, var(--warning-background))`,
    borderColor: `color-mix(in srgb, var(--danger-border) ${near}%, var(--warning-border))`,
  }
}
