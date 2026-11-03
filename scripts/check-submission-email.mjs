import nodemailer from "nodemailer"

const user = process.env.GMAIL_SMTP_USER?.trim() || "coresystechng@gmail.com"
const pass = process.env.GMAIL_SMTP_APP_PASSWORD?.replace(/\s/g, "")
if (!pass || pass === "[SENSITIVE]") {
  console.error("Set GMAIL_SMTP_APP_PASSWORD to a Google app password for GMAIL_SMTP_USER.")
  process.exitCode = 1
} else {
  try {
    await nodemailer.createTransport({
      host: "smtp.gmail.com", port: 465, secure: true, auth: { user, pass },
      connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 20_000,
    }).verify()
    console.log("Gmail SMTP connection and authentication succeeded. No email was sent.")
  } catch (error) {
    // Do not print the raw error: SMTP replies can contain private details.
    console.error(error?.code === "EAUTH"
      ? "Gmail rejected authentication. Generate a Google app password for the sending account and update GMAIL_SMTP_APP_PASSWORD."
      : "SMTP connection check failed. Check network connectivity and Gmail SMTP configuration.")
    process.exitCode = 1
  }
}
