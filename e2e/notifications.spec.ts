import { expect, test } from "@playwright/test"

test("owner can open a personal notification and return to client submissions", async ({ page }) => {
  const submission = {
    id: "submission-1",
    fullName: "Test Client",
    email: "client@example.com",
    submittedAt: "2026-11-27T09:00:00.000Z",
    convertedAt: null,
    assignmentId: null,
    teamId: null,
    files: [{ index: 0, name: "Research manuscript.pdf", mimeType: "application/pdf", sizeBytes: 1024, status: "ready" }],
  }
  const notification = {
    id: "notification-1",
    eventKey: "submission-1",
    type: "submission.ready",
    title: "New client submission",
    body: "Review the uploaded files.",
    createdAt: "2026-11-27T10:00:00.000Z",
    readAt: null,
  }
  await page.route("**/src/api/users.ts*", (route) => route.fulfill({ contentType: "application/javascript", body: `
    export const getOrCreateUser = async user => ({ ...user, activeTeamId: 1, dashboardFilters: { types: [], priorities: [], statuses: [] }, createdAt: '2026-01-01' });
    export const updateProfile = async () => { throw new Error('Outside this fixture'); };
    export const updateDashboardFilters = updateProfile;
    export const updateActiveTeamSelection = updateProfile;
  ` }))
  await page.route("**/src/lib/auth.ts*", (route) => route.fulfill({ contentType: "application/javascript", body: `
    export const isNeonAuthConfigured = true;
    const user = { id: 'owner', email: 'owner@example.com', name: 'Owner' };
    export const getNeonAuthClient = () => ({
      useSession: () => ({ isPending: false, data: { user } }),
      getSession: async () => ({ data: { user, session: { token: 'test-token' } } }),
      signOut: async () => undefined
    });
  ` }))
  let wasRead = false
  let markReadAuthorization = ""
  let markReadBody: unknown = null
  await page.route(/\/api\/notifications(?:\?|$)/, async (route) => {
    const request = route.request()
    if (request.method() === "POST") {
      markReadAuthorization = request.headers().authorization ?? ""
      markReadBody = request.postDataJSON()
      wasRead = true
      await route.fulfill({ contentType: "application/json", body: "true" })
      return
    }
    const url = new URL(request.url())
    if (url.searchParams.get("view") === "unread") {
      await route.fulfill({ contentType: "application/json", body: wasRead ? "0" : "1" })
      return
    }
    await route.fulfill({ contentType: "application/json", body: JSON.stringify({ items: [{ ...notification, readAt: wasRead ? "2026-11-27T10:01:00.000Z" : null }], nextCursor: null }) })
  })
  await page.route(/\/api\/client-submissions(?:\?|$)/, (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ submissions: [submission], nextCursor: null, teams: [] }) }))
  await page.goto("/client-submissions", { waitUntil: "domcontentloaded" })
  await expect(page.getByRole("heading", { name: "Client submissions" })).toBeVisible()
  await expect(page.getByRole("heading", { name: "Test Client" })).toBeVisible()
  await expect(page.getByText("Research manuscript.pdf", { exact: true })).toBeVisible()
  await expect(page.getByRole("link", { name: "Open notifications, 1 unread", exact: true })).toBeVisible()
  await page.getByRole("link", { name: "Open notifications, 1 unread", exact: true }).click()
  await expect(page).toHaveURL(/\/notifications$/)
  await expect(page.getByRole("heading", { name: "Notifications" })).toBeVisible()
  await expect(page.getByRole("button", { name: "New client submission", exact: true })).toBeVisible()
  await page.getByRole("button", { name: "New client submission", exact: true }).click()
  await expect(page).toHaveURL(/\/client-submissions$/)
  expect(markReadAuthorization).toBe("Bearer test-token")
  expect(markReadBody).toEqual({ action: "markRead", notificationId: "notification-1" })
  await expect(page.getByRole("heading", { name: "Client submissions" })).toBeVisible()
  await expect(page.getByRole("heading", { name: "Test Client" })).toBeVisible()
  await expect(page.getByText("Research manuscript.pdf", { exact: true })).toBeVisible()
  await expect(page.getByRole("link", { name: "Open notifications", exact: true })).toBeVisible()
})
