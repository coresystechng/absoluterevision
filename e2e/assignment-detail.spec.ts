import { readFile } from "node:fs/promises"
import { expect, test } from "@playwright/test"

const filename = `Assignment-${"VeryLongDocumentTitle".repeat(9)}.pptx`
const timestamp = "2026-10-12T10:00:00Z"
const assignment = {
  id: 42, trackingCode: "", userId: "owner", teamId: 1, teamName: "Editorial", currentUserRole: "admin",
  assigneeUserId: "owner", assigneeName: "Owner", assigneeEmail: "owner@example.com", title: "Research brief",
  category: "Assignment", priority: "high", status: "ongoing", progressStage: "content-refinement", dueDate: null,
  dueTime: null, progress: 60, notes: null, createdAt: timestamp, updatedAt: timestamp,
}

test("assignment actions and document preview fit the viewport", async ({ page }, testInfo) => {
  const bytes = await readFile(new URL("./fixtures/pptx-renderer/complex.pptx", import.meta.url))
  await page.route("**/src/lib/auth.ts*", (route) => route.fulfill({ contentType: "application/javascript", body: `
    export const isNeonAuthConfigured = true;
    const user = { id: 'owner', email: 'owner@example.com', name: 'Owner' };
    export const getNeonAuthClient = () => ({
      useSession: () => ({ isPending: false, data: { user } }),
      getSession: async () => ({ data: { user, session: { token: 'test-token' } } }),
      signOut: async () => undefined
    });
  ` }))
  await page.route("**/src/api/users.ts*", (route) => route.fulfill({ contentType: "application/javascript", body: `
    export const getOrCreateUser = async user => ({ ...user, activeTeamId: 1, dashboardFilters: { types: [], priorities: [], statuses: [] } });
    export const updateActiveTeamSelection = async () => { throw new Error('Outside this fixture'); };
  ` }))
  await page.route("**/src/api/assignments.ts*", (route) => route.fulfill({ contentType: "application/javascript", body: `
    export const getById = async () => (${JSON.stringify(assignment)});
    export const getActivities = async () => [];
  ` }))
  await page.route("**/api/dropbox/status", (route) => route.fulfill({ json: { isConfigured: true, isConnected: true } }))
  await page.route("**/api/assignment-files?assignmentId=42", (route) => route.fulfill({ json: { files: [{
    id: 1, assignmentId: 42, userId: "owner", provider: "dropbox", name: filename,
    mimeType: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    sizeBytes: bytes.length, category: "brief", status: "ready", createdAt: timestamp,
  }] } }))
  await page.route("**/api/assignment-files/read?fileId=1", (route) => route.fulfill({ body: bytes }))
  await page.route("**/api/notifications?view=unread", (route) => route.fulfill({ json: 0 }))

  await page.goto("/assignments/42", { waitUntil: "domcontentloaded" })
  await expect(page.getByRole("heading", { name: "Research brief" })).toBeVisible({ timeout: 15_000 })
  const actions = page.getByRole("button", { name: "Assignment actions" })
  await expect(actions.locator("..").getByRole("link", { name: "Dashboard" })).toBeVisible()
  await expect(page.getByRole("button", { name: "Edit", exact: true })).toHaveCount(0)
  await actions.click()
  await expect(page.getByRole("menuitem", { name: "Edit" })).toBeVisible()
  await expect(page.getByRole("menuitem", { name: "Delete" })).toBeVisible()
  await page.keyboard.press("Escape")
  const status = page.getByRole("img", { name: "Dropbox connected" })
  await status.focus()
  await expect(page.getByRole("tooltip")).toHaveText("Dropbox connected")

  const file = page.getByRole("group", { name: filename })
  const name = file.getByText(filename, { exact: true })
  await expect(name).toHaveCSS("text-overflow", "ellipsis")
  await expect(name).toHaveCSS("white-space", "nowrap")
  const download = file.getByRole("button", { name: "Download", exact: true })
  await expect(download.locator(".lucide-download")).toBeVisible()
  if (testInfo.project.name === "mobile-chromium") {
    await expect(download.getByText("Download", { exact: true })).toBeHidden()
    expect(await name.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true)
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(await page.evaluate(() => document.documentElement.clientWidth))
  await file.getByRole("button", { name: "View", exact: true }).click()
  const preview = page.getByRole("dialog", { name: filename })
  await expect(preview).toBeVisible()
  await expect(preview.getByRole("region", { name: "Presentation slides" })).toHaveAttribute("aria-busy", "false")
  await preview.getByRole("button", { name: "Close", exact: true }).click()
  await expect(preview).toHaveCount(0)
})
