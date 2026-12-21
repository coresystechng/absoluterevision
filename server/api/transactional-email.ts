import { createGmailTransport, gmailSmtpConfiguration, isSingleEmailAddress } from "./gmail-smtp.js"

export function configuredOrigin() {
  if (process.env.VERCEL_ENV === "preview") return null
  const configured = process.env.ASSIGNMENT_EMAIL_ORIGIN
    ?? (process.env.VERCEL_ENV === "production" ? process.env.WEB_PUSH_ORIGIN : undefined)
  const value = configured?.trim().replace(/\/$/, "")
  if (!value) return null
  try {
    const url = new URL(value)
    return url.protocol === "https:" && url.origin === value && /^[a-z0-9.-]+$/.test(url.hostname) ? value : null
  } catch {
    return null
  }
}

export async function sendTransactionalEmail(email: string, build: (origin: string) => {subject: string; html: string; text: string}) {
  const origin = configuredOrigin()
  const smtp = gmailSmtpConfiguration()
  if (!origin || !smtp || !isSingleEmailAddress(email)) return false
  try {
    const transport = createGmailTransport(smtp, { connectionTimeout: 3000, greetingTimeout: 3000, socketTimeout: 4000 })
    const result = await transport.sendMail({ from: smtp.from, to: { name: "", address: email }, ...build(origin) })
    return result.accepted.length > 0
  } catch {
    console.warn("transactional_email_delivery_failed")
    return false
  }
}
