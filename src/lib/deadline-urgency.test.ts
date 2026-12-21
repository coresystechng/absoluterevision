import { describe, expect, it } from "vitest"

import { getDeadlineUrgency } from "@/lib/deadline-urgency"

const now = new Date("2026-12-21T10:00:00")

describe("deadline urgency labels", () => {
  it("uses plain-language labels and a red-to-yellow closeness scale", () => {
    expect(getDeadlineUrgency("2026-12-21", "12:00", now)).toMatchObject({ label: "Due in 2 hours" })
    expect(getDeadlineUrgency("2026-12-21", "11:00", now).label).toBe("Due in an hour")
    expect(getDeadlineUrgency("2026-12-21", "10:30", now).label).toBe("Due in 30 minutes")
    expect(getDeadlineUrgency("2026-12-21", "22:00", now).label).toBe("Due today")
    expect(getDeadlineUrgency("2026-12-22", "18:00", now).label).toBe("Due tomorrow")
    expect(getDeadlineUrgency("2026-12-23", "10:00", now).label).toBe("Due in 2 days")
    expect(getDeadlineUrgency("2026-12-28", "10:00", now).label).toBe("Due in a week")
    expect(getDeadlineUrgency("2027-01-04", "10:00", now).label).toBe("Due in 2 weeks")
    expect(getDeadlineUrgency("2026-12-21", "08:00", now).label).toBe("Overdue by 2 hours")
    expect(getDeadlineUrgency("2026-12-20", "10:00", now).label).toBe("Overdue by a day")

    const soon = getDeadlineUrgency("2026-12-21", "12:00", now).closeness
    const tomorrow = getDeadlineUrgency("2026-12-22", "18:00", now).closeness
    const week = getDeadlineUrgency("2026-12-28", "10:00", now).closeness
    const later = getDeadlineUrgency("2027-02-03", "12:00", now).closeness
    expect(soon).toBeGreaterThan(tomorrow)
    expect(tomorrow).toBeGreaterThan(week)
    expect(week).toBeGreaterThan(later)
    expect(later).toBe(0)
    expect(getDeadlineUrgency("2026-12-20", "10:00", now).closeness).toBe(1)
  })
})
