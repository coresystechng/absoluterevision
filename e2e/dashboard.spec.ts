import { expect, test } from "@playwright/test"

const title = "ResearchBrief".repeat(12)

test.beforeEach(async ({ page }) => {
  const assignment = {
    id: 42, teamId: 1, teamName: "Editorial", currentUserRole: "admin",
    assigneeUserId: "owner", assigneeEmail: `${"longname".repeat(14)}@example.com`,
    title, category: "Assignment", priority: "high", status: "ongoing",
    progressStage: "content-refinement", progress: 60, dueDate: "2026-12-27",
    dueTime: null, notes: `See the brief at https://example.com/${"reference".repeat(16)}`,
  }

  await page.clock.setFixedTime(new Date("2026-12-28T12:00:00"))
  await page.route("**/src/lib/auth.ts*", (route) => route.fulfill({ contentType: "application/javascript", body: `
    export const isNeonAuthConfigured = true;
    const user = { id: 'owner', email: 'owner@example.com', name: 'Owner' };
    export const getNeonAuthClient = () => ({
      useSession: () => ({ isPending: false, data: { user } }),
      getSession: async () => ({ data: { user, session: { token: 'test-token' } } }),
    });
  ` }))
  await page.route("**/src/api/users.ts*", (route) => route.fulfill({ contentType: "application/javascript", body: `
    export const getOrCreateUser = async user => ({
      ...user, activeTeamId: 1, dashboardFilters: { types: [], priorities: [], statuses: ['ongoing'] },
    });
    export const updateActiveTeamSelection = async () => { throw new Error('Outside this fixture'); };
  ` }))
  await page.route("**/src/api/teams.ts*", (route) => route.fulfill({ contentType: "application/javascript", body: `
    export const getTeams = async () => [{ id: 1, name: 'Editorial', adminUserId: 'owner', role: 'admin' }];
    export const getTeamMembers = async () => [
      { userId: 'owner', displayName: 'Owner', role: 'admin' },
      { userId: 'editor', displayName: 'Editor', role: 'member' },
    ];
  ` }))
  await page.route("**/src/api/assignments.ts*", (route) => route.fulfill({ contentType: "application/javascript", body: `
    export const getAll = async () => ${JSON.stringify([assignment])};
    export const create = async (userId, input) => ({
      ...input, id: 43, userId, teamName: 'Editorial', currentUserRole: 'admin',
      assigneeName: input.assigneeUserId === 'editor' ? 'Editor' : 'Owner',
    });
  ` }))
  await page.route((url) => url.pathname.startsWith("/api/"), (route) => route.fulfill({ json: { count: 0 } }))

  await page.goto("/dashboard")
})

test("dashboard fits the viewport with long assignment text", async ({ page }) => {
  const card = page.getByRole("link", { name: `Open ${title}`, exact: true })
  await expect(card).toBeVisible()
  const pageFits = () => page.evaluate(() => document.documentElement.scrollWidth === document.documentElement.clientWidth)
  expect(await pageFits()).toBe(true)
  expect(await card.evaluate((element) => element.scrollWidth === element.clientWidth)).toBe(true)

  const heading = page.getByRole("heading", { name: "Dashboard" })
  const alarm = page.getByRole("button", { name: "Show deadlines" })
  const switchLabel = page.getByText("Show team assignments", { exact: true })
  const workloadSwitch = page.getByRole("switch", { name: "Show team assignments" })
  await expect(workloadSwitch).toBeChecked()
  await switchLabel.click()
  await expect(workloadSwitch).not.toBeChecked()

  expect(await alarm.evaluate((button) => {
    const row = button.parentElement!.getBoundingClientRect()
    return button.getBoundingClientRect().right === row.right
  })).toBe(true)
  expect((await alarm.boundingBox())!.y).toBeLessThan((await heading.boundingBox())!.y + 10)
  if (page.viewportSize()!.width < 640) {
    expect(await workloadSwitch.evaluate((control) => {
      const main = control.closest("main")!
      return control.getBoundingClientRect().right === main.getBoundingClientRect().right - parseFloat(getComputedStyle(main).paddingRight)
    })).toBe(true)
  }
  await expect(alarm.locator("svg")).toHaveCSS("animation-name", "deadline-wiggle")
  await page.emulateMedia({ reducedMotion: "reduce" })
  await expect(alarm.locator("svg")).toHaveCSS("animation-name", "none")
  await alarm.click()
  await expect(page.getByRole("heading", { name: "Deadlines" })).toBeVisible()
  await page.getByRole("button", { name: /^Filter/ }).first().click()
  await expect(page.getByRole("combobox", { name: "Sort assignments by" })).toBeVisible()
  expect(await pageFits()).toBe(true)
})

test("admins can delegate a Website job, skip stages and filter for it", async ({ page }) => {
  await page.getByRole("button", { name: "New assignment" }).click()
  const dialog = page.getByRole("dialog")
  const labels = await dialog.locator("label").allTextContents()
  await dialog.getByLabel("Title").fill("Update homepage banner")
  await dialog.getByRole("combobox", { name: "Type", exact: true }).click()
  await page.getByRole("option", { name: "Website" }).click()
  await expect(dialog.locator("label")).toHaveText(labels)
  await dialog.getByRole("combobox", { name: "Assignee" }).click()
  await page.getByRole("option", { name: "Editor" }).click()
  await dialog.getByRole("combobox", { name: "Progress" }).click()
  await page.getByRole("option", { name: /Testing & QA.*75%/ }).click()
  await dialog.getByRole("button", { name: "Save assignment" }).click()

  const card = page.getByRole("link", { name: "Open Update homepage banner" })
  await expect(card).toContainText("Editor")
  await expect(card.getByRole("progressbar")).toHaveAttribute("aria-valuetext", "Testing & QA, 75%")
  await page.getByRole("button", { name: /^Filter/ }).first().click()
  await page.getByRole("button", { name: /Filter by assignment type/ }).click()
  await page.getByRole("menuitemcheckbox", { name: "Website" }).click()
  await page.keyboard.press("Escape")
  await expect(card).toBeVisible()
  await expect(page.getByRole("link", { name: `Open ${title}` })).toHaveCount(0)
})
