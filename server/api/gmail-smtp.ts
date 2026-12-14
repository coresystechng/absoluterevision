import nodemailer from "nodemailer"

export function gmailSmtpConfiguration() {
  const password = process.env.GMAIL_SMTP_APP_PASSWORD?.replace(/\s/g, "")
  const email = process.env.GMAIL_SMTP_USER?.trim() || "coresystechng@gmail.com"
  if (!password || password === "[SENSITIVE]" || !isSingleEmailAddress(email)) return null
  return { password, email, from: { name: "Absolute Revision", address: email } }
}

export function isSingleEmailAddress(email: string) {
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && !/[<>()\x5b\x5d,;:"\\]/.test(email)
}

export function createGmailTransport(
  config: NonNullable<ReturnType<typeof gmailSmtpConfiguration>>,
  timeouts = { connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 20_000 },
) {
  return nodemailer.createTransport({
    host: "smtp.gmail.com", port: 465, secure: true,
    auth: { user: config.email, pass: config.password },
    ...timeouts,
  })
}
