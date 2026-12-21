import { describe, expect, it } from "vitest"

import { canSubmitForReview, canViewClientSubmissions } from "../../shared/permissions.js"
import { permissionActor } from "./permissions.js"

describe("server permission actors", () => {
  it("treats the configured owner as an administrative actor", () => {
    process.env.DROPBOX_OWNER_USER_ID = "owner"
    const actor = permissionActor({
      userId: "owner",
      role: "member",
      assigneeUserId: "member",
      status: "ongoing",
    })
    expect(actor.isOwner).toBe(true)
    expect(actor.role).toBe("member")
  })

  it("allows review submission only at the final working stage", () => {
    const actor = permissionActor({
      userId: "member",
      role: "member",
      assigneeUserId: "member",
      status: "ongoing",
    })
    expect(canSubmitForReview(actor, { progressStage: "final-review", finalStage: "final-review" })).toBe(true)
    expect(canSubmitForReview(actor, { progressStage: "drafting", finalStage: "final-review" })).toBe(false)
  })

  it("keeps client submissions away from ordinary members", () => {
    expect(canViewClientSubmissions({ userId: "member", ownerUserId: "owner", isAdminOfOwnerTeam: false })).toBe(false)
    expect(canViewClientSubmissions({ userId: "owner", ownerUserId: "owner", isAdminOfOwnerTeam: false })).toBe(true)
  })
})
