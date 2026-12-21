import { readFileSync, writeFileSync } from "node:fs"
import { assignmentMessage, invitationMessage, submissionMessage } from "../server/api/email-templates.ts"

const origin = "https://example.com"
const messages = [
  submissionMessage(origin, 3),
  invitationMessage(origin, { email: "ada@example.com", token: "INV-ABCDEF-123456-7890AB", expiresAt: "2026-12-23T12:00:00Z" }),
  ...["assigned", "reassigned", "updated", "completed", "reopened", "brief"].map(kind =>
    assignmentMessage(origin, kind, 1042, "Research proposal", "18 Dec 2026 · 17:00 WAT")),
]
const samples = messages.map(({ html }) => html.split(/<body[^>]*>/)[1].split("</body>")[0]
  .replace(origin + "/icons/", "../../public/icons/").replace(/href="[^"]*"/, 'aria-disabled="true"'))
const path = new URL("../docs/email-preview/index.html", import.meta.url)
writeFileSync(path, readFileSync(path, "utf8").replace(/\/\* samples \*\/.*\/\* end \*\//s,
  () => "/* samples */" + JSON.stringify(samples) + "/* end */"))
