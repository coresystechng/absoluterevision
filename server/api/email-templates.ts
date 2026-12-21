function escapeHtml(value: string) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;")
}

function render(origin: string, path: string, ...fields: [category: string, title: string, message: string, label: string, detail: string, action: string, reason: string]) {
  const [category,title,message,label,detail,action,reason] = fields.map(escapeHtml)
  const link = new URL(path, origin).href
  return {
    subject: fields[1],
    text: [fields[1], fields[2], fields[3] + "\n" + fields[4], fields[5] + ": " + link, fields[6]].join("\n\n"),
    html: `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<style>@font-face{font-family:'Geist Sans';src:url(${origin}/fonts/geist-sans-variable.woff2)}@font-face{font-family:'Geist Serif';src:url(${origin}/fonts/geist-serif-regular.woff2)}</style></head>
<body style="margin:0;padding:24px 8px;background:#eae6d4"><div style="display:none;max-height:0;overflow:hidden">${title}</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#eae6d4;font:16px 'Geist Sans',Arial,sans-serif;color:#1f2a24"><tr><td align="center">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#fbfaf2;border:1px solid #d3d0bd;border-radius:14px;text-align:left">
<tr><td style="padding:23px 7%;font-size:19px;font-weight:650;letter-spacing:-.6px;border-bottom:1px solid #dfddce"><img alt="" width="34" src="${origin}/icons/pwa-192x192.png" style="vertical-align:middle;margin-right:8px">Absolute Revision</td></tr>
<tr><td style="padding:32px 7%">
<div style="font-size:11px;letter-spacing:1.8px;color:#355f4b;font-weight:700;text-transform:uppercase">${category}</div>
<h1 style="font:normal 34px/1.12 'Geist Serif',Georgia,serif;letter-spacing:-1px;margin:12px 0 16px">${title}</h1>
<p style="margin:0;color:#49564d;overflow-wrap:anywhere;line-height:1.55">${message}</p>
<div style="background:#eef0e4;border-left:3px solid #355f4b;border-radius:0 8px 8px 0;margin:24px 0;padding:15px 16px;overflow-wrap:anywhere">
<div style="font-size:13px;color:#59625b;margin-bottom:5px">${label}</div>
<strong style="font-weight:600">${detail}</strong></div>
<a href="${link}" style="display:inline-block;padding:14px 21px;background:#355f4b;color:#fffdf5;border-radius:9px;font-size:15px;font-weight:600;text-decoration:none">${action} &nbsp; →</a>
</td></tr>
<tr><td style="border-top:1px solid #dfddce;padding:20px 7%;font-size:13px;line-height:1.5;color:#59625b">${reason}</td></tr>
</table></td></tr></table></body></html>`,
  }
}

const events = {
  assigned: ['New assignment','You’ve been assigned a new project. Review the brief and check the deadline before you start.'],
  reassigned: ['Reassigned to you','You’re now responsible for this assignment. Check the latest files and deadline.'],
  updated: ['Details updated','The assignment details have changed. Review the latest instructions before continuing.'],
  completed: ['Assignment complete','This assignment has been marked complete. You can still open it to review the final files.'],
  reopened: ['Assignment reopened','This assignment is active again. Review the brief for any changes.'],
  brief: ['New brief file','A file has been added to the brief. Check it for new instructions.'],
  'review-submitted': ['Work submitted for review','An assignment is ready for your review.'],
  'revision-requested': ['Revisions requested','An admin asked for changes before this assignment can be completed.'],
  blocked: ['Assignment blocked','An assignment was flagged as blocked and needs attention.'],
  'extension-requested': ['Deadline extension requested','A team member asked to change an assignment deadline.'],
  'extension-approved': ['Extension approved','Your deadline extension was approved.'],
  'extension-rejected': ['Extension declined','Your deadline extension was not approved.']
} as const

export type AssignmentKind = keyof typeof events

export function assignmentMessage(origin: string, kind: AssignmentKind, id: number, title: string, due: string | null) {
  const [heading, message] = events[kind]
  return render(origin, `/assignments/${id}`, `Assignment #${id}`, heading, message,
    due && kind !== "completed" ? "Due " + due : "Project", title, "View assignment",
    "You received this update because this assignment is linked to your account.")
}

export function submissionMessage(origin: string, count: number, submissions = 1) {
  const multiple = submissions > 1
  return render(origin, "/client-submissions", "Inbox", multiple ? submissions + " new client submissions" : "New client submission",
    "Open your submissions to review the uploaded documents and instructions.",
    "Files ready for review", count === 1 ? "1 file" : count + " files", "View submissions",
    "You received this email because you manage client submissions.")
}

export function invitationMessage(origin: string, invite: {email: string; token: string; expiresAt: string}) {
  const expiry = new Date(invite.expiresAt).toLocaleString("en-GB", {
    timeZone: "Africa/Lagos", dateStyle: "medium", timeStyle: "short",
  })
  return render(origin, "/sign-up", "Team invitation", "You’re invited to Absolute Revision",
    `Registration is invite-only. Use ${invite.email} and the one-time access token below to create your account and join your team.`,
    "One-time access token", invite.token, "Create account",
    `This token expires on ${expiry} WAT. Keep it private. If you weren’t expecting an invitation, ignore this email.`)
}
