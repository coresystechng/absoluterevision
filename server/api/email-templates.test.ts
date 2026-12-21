import { expect, it, vi } from "vitest"
import { assignmentMessage, invitationMessage, submissionMessage } from "./email-templates.js"
import { sendTransactionalEmail } from "./transactional-email.js"

const origin = "https://example.com"

it("keeps invite credentials out of links and subjects", () => {
  const token = "INV-ABCDEF-123456-7890AB"
  const mail = invitationMessage(origin, { token, email: "ada@example.com", expiresAt: "2026-12-23T12:00:00Z" })
  expect(mail.html).toContain('href="https://example.com/sign-up"')
  expect(mail.subject).not.toContain(token)
  for (const body of [mail.html, mail.text]) {
    expect(body.split(token)).toHaveLength(2)
    expect(body).toContain("13:00 WAT")
    expect(body).toContain("ada@example.com")
  }
})

it("escapes assignment content and links all six events to the assignment", () => {
  for (const kind of ["assigned", "reassigned", "updated", "brief", "completed", "reopened"] as const) {
    const mail = assignmentMessage(origin, kind, 12, "<img>&", null)
    expect(mail.html).toContain("&lt;img&gt;&amp;")
    expect(mail.html).toContain('href="https://example.com/assignments/12"')
    expect(mail.text).toContain("https://example.com/assignments/12")
  }
})

it("groups a maintenance batch into one submission notice", () => {
  expect(submissionMessage(origin, 1).text).toContain("1 file\n")
  expect(submissionMessage(origin, 4, 2).text).toContain("2 new client submissions")
})

it("does not build invitation mail on preview deployments", async () => {
  vi.stubEnv("VERCEL_ENV", "preview")
  try {
    const build = vi.fn()
    expect(await sendTransactionalEmail("ada@example.com", build)).toBe(false)
    expect(build).not.toHaveBeenCalled()
  } finally { vi.unstubAllEnvs() }
})
