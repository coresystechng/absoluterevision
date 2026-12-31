import { Readable } from "node:stream"
import { PGlite } from "@electric-sql/pglite"
import { createNotifboxServer } from "@clnsdzy/notifbox/server"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

import {
  createInboxAdapter,
  createNotificationsFetchHandler,
  initializeNotifboxSchema,
  toNotificationsFetchRequest,
} from "./notifications.js"
import type { ApiRequest } from "./http.js"
import { createPushDrain } from "./notification-push.js"
import { assignmentEmailSchema } from "./assignment-email-schema.js"
import { nextDeadlineReminderAt } from "./deadline-reminder-schema.js"

let pg: PGlite
const query = async <T>(sql: string, params: readonly unknown[] = []) =>
  (await pg.query(sql, [...params])).rows as T[]

function trustedAssignmentMutation(sql: string) {
  return pg.exec(`BEGIN;
    SELECT set_config('absoluterevision.assignment_mutation', 'on', TRUE);
    ${sql}
    COMMIT;`)
}

beforeAll(async () => {
  pg = await PGlite.create()
  await pg.exec(`
    CREATE ROLE browser_client NOLOGIN;
    CREATE TABLE assignments (
      id INTEGER PRIMARY KEY, team_id INTEGER NOT NULL, status TEXT NOT NULL,
      progress_stage TEXT NOT NULL DEFAULT 'ai-draft',
      title TEXT NOT NULL DEFAULT 'Research brief', category TEXT NOT NULL DEFAULT 'Assignment',
      user_id TEXT NOT NULL DEFAULT 'owner', assignee_user_id TEXT, priority TEXT NOT NULL DEFAULT 'medium',
      notes TEXT, due_date DATE, due_time TIME, updated_at TIMESTAMPTZ
    );
    CREATE TABLE team_memberships (
      team_id INTEGER NOT NULL, user_id TEXT NOT NULL, PRIMARY KEY (team_id, user_id)
    );
    GRANT SELECT, INSERT, UPDATE ON assignments TO browser_client;
    CREATE TABLE client_submissions (
      id UUID PRIMARY KEY, owner_user_id TEXT NOT NULL, notification_eligible BOOLEAN NOT NULL DEFAULT TRUE,
      submitted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), converted_at TIMESTAMPTZ, cleanup_started_at TIMESTAMPTZ
    );
    CREATE TABLE client_submission_files (
      submission_id UUID NOT NULL REFERENCES client_submissions(id), file_index SMALLINT NOT NULL,
      status TEXT NOT NULL, PRIMARY KEY (submission_id, file_index)
    );
  `)
  await pg.exec(assignmentEmailSchema)
  await initializeNotifboxSchema(query, "browser_client", "owner")
}, 60_000)

beforeEach(async () => {
  await pg.exec("TRUNCATE notifbox_private.push_devices, notifbox_private.recipient_notifications, notifbox_private.notifications, client_submission_files, client_submissions, assignments, team_memberships RESTART IDENTITY CASCADE")
})

afterAll(async () => { await pg?.close() })

describe("private Notifbox PostgreSQL adapter", () => {
  it("pushes a private handoff only to the current assignee's subscribed device", async () => {
    const origin = "https://app.example.test"
    const publicKey = "test-key"
    const p256dh = Buffer.concat([Buffer.from([4]), Buffer.alloc(64)]).toString("base64url")
    const auth = Buffer.alloc(16).toString("base64url")
    const endpoint = "https://fcm.googleapis.com/fcm/send/member"
    await query(`INSERT INTO notifbox_private.push_devices
      (workspace_id, recipient_id, origin, vapid_public_key, endpoint, p256dh, auth)
      VALUES ('intake/member', 'member', $1, $2, $3, $4, $5),
        ('intake/teammate', 'teammate', $1, $2, 'https://fcm.googleapis.com/fcm/send/teammate', $4, $5)`,
    [origin, publicKey, endpoint, p256dh, auth])
    await trustedAssignmentMutation(`
      SELECT set_config('absoluterevision.assignment_actor', 'owner', TRUE);
      INSERT INTO team_memberships VALUES (1, 'owner'), (1, 'member'), (1, 'teammate');
      INSERT INTO assignments (id, team_id, status, assignee_user_id, title, notes)
      VALUES (101, 1, 'ongoing', 'member', 'Private assignment', 'Private notes'),
        (102, 1, 'ongoing', 'member', 'Reassigned before push', NULL);
      UPDATE assignments SET assignee_user_id = 'owner' WHERE id = 102;
    `)
    const send = vi.fn().mockResolvedValue({ status: 201, headers: new Headers() })
    const drain = createPushDrain({ origin, publicKey, send }, "owner", { actorId: "owner" }, query)
    await expect(drain.dispatch({ limit: 4 })).resolves.toMatchObject({ claimed: 1, sent: 1 })
    expect(send).toHaveBeenCalledExactlyOnceWith({ endpoint, keys: { p256dh, auth } }, {
      notifbox: 1, id: expect.any(String), title: "New task assigned",
      body: "You have been assigned a new task.", path: "/assignments/101",
    })
    const memberScope = { workspaceId: "intake/member", recipientId: "member" }
    const ownerScope = { workspaceId: "intake/owner", recipientId: "owner" }
    const inbox = createInboxAdapter(query)
    expect((await inbox.listInbox(memberScope)).map(item => item.type)).toEqual(["assignment.handoff"])
    expect((await inbox.listInbox(ownerScope)).map(item => item.type)).toContain("assignment.created")
  })

  it("publishes each of the eleven checkpoints once using the Lagos date-only cutoff", async () => {
    const deadline = Date.parse("2030-01-20T22:59:00Z")
    const offsets = [10080, 5040, 1440, 720, 360, 180, 90, 60, 30, 10, 5]
    await pg.exec(`INSERT INTO team_memberships VALUES (1, 'owner'), (2, 'other');
      INSERT INTO team_memberships VALUES (1, 'member');
      INSERT INTO assignments (id, team_id, status, due_date, deadline_reminders_since, assignee_user_id) VALUES
        (101, 1, 'not-started', '2030-01-20', '2030-01-01', 'member'),
        (102, 1, 'completed', '2030-01-20', '2030-01-01', 'member'),
        (103, 2, 'ongoing', '2030-01-20', '2030-01-01', NULL),
        (104, 1, 'ongoing', NULL, '2030-01-01', 'member');`)
    const tick = (at: number) => query<{ published: number }>(
      "SELECT notifbox_private.publish_deadline_reminders('owner', $1) AS published", [new Date(at).toISOString()],
    )
    for (const minutes of offsets) {
      const at = deadline - minutes * 60_000
      expect(await tick(at - 1000)).toEqual([{ published: 0 }])
      expect(await tick(at + 50_000)).toEqual([{ published: 1 }])
      expect(await tick(at + 60_000)).toEqual([{ published: 0 }])
    }
    expect(await tick(deadline)).toEqual([{ published: 2 }])
    expect(await tick(deadline + 60_000)).toEqual([{ published: 0 }])
    expect(await query(`SELECT workspace_id FROM notifbox_private.notifications
      WHERE type = 'assignment.overdue' ORDER BY workspace_id`))
      .toEqual([{ workspace_id: "intake/member" }, { workspace_id: "intake/owner" }])
    expect(await query(`SELECT source_assignment_id AS id, deadline_reminder_minutes AS minutes
      FROM notifbox_private.notifications WHERE type = 'assignment.deadline-reminder' ORDER BY sequence_id`)).toEqual(offsets.map(minutes => ({ id: 101, minutes })))
  })

  it("skips stale checkpoints and stops queued pushes on completion or deadline edits", async () => {
    const origin = "https://app.example.test"
    const publicKey = "test-key"
    const endpoint = "https://fcm.googleapis.com/fcm/send/test-device"
    const p256dh = Buffer.concat([Buffer.from([4]), Buffer.alloc(64)]).toString("base64url")
    const auth = Buffer.alloc(16).toString("base64url")
    await query(`INSERT INTO notifbox_private.push_devices
      (workspace_id, recipient_id, origin, vapid_public_key, endpoint, p256dh, auth)
      VALUES ('intake/owner', 'owner', $1, $2, $3, $4, $5)`, [origin, publicKey, endpoint, p256dh, auth])
    await pg.exec(`INSERT INTO team_memberships VALUES (1, 'owner');
      WITH deadline AS (
        SELECT date_trunc('minute', now() AT TIME ZONE 'Africa/Lagos') + INTERVAL '5 minutes' AS local_time
      )
      INSERT INTO assignments (id, team_id, status, title, due_date, due_time, deadline_reminders_since)
      SELECT id, 1, 'ongoing', 'Private title', local_time::date, local_time::time, now() - INTERVAL '1 day'
      FROM deadline CROSS JOIN generate_series(101, 103) id;`)
    const tick = () => query<{ published: number }>(
      "SELECT notifbox_private.publish_deadline_reminders('owner', statement_timestamp()) AS published",
    )
    expect(await tick()).toEqual([{ published: 3 }])
    await pg.exec(`UPDATE assignments SET status = 'completed' WHERE id = 101;
      UPDATE assignments SET due_date = due_date + 1 WHERE id = 102;`)
    const [next] = await query<{ next: number }>(`SELECT ${nextDeadlineReminderAt} AS next`, ["owner"])
    expect(next.next).toBeGreaterThan(Date.now())
    expect(next.next).toBeLessThanOrEqual(Date.now() + 5 * 60_000)
    const send = vi.fn().mockResolvedValue({ status: 201, headers: new Headers() })
    await expect(createPushDrain({ origin, publicKey, send }, "owner", { deadlineRemindersOnly: true }, query)
      .dispatch({ limit: 3 })).resolves.toMatchObject({ skipped: 2, sent: 1 })
    expect(send).toHaveBeenCalledExactlyOnceWith({ endpoint, keys: { p256dh, auth } }, {
      notifbox: 1, id: expect.any(String), title: "Deadline approaching",
      body: "An assignment is due in about 5 minutes.", path: "/assignments/103",
    })
    await pg.exec("UPDATE assignments SET status = 'ongoing' WHERE id = 101")
    expect(await tick()).toEqual([{ published: 0 }])
    expect(await query(`SELECT count(*)::int AS total FROM notifbox_private.notifications`)).toEqual([{ total: 3 }])
  })

  it("skips table and trigger DDL on the second initialization of a migrated database", async () => {
    await pg.exec(`CREATE FUNCTION public.reject_repeated_migration() RETURNS event_trigger
      LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'unexpected migration DDL'; END $$;
      CREATE EVENT TRIGGER reject_repeated_migration ON ddl_command_start
      WHEN TAG IN ('ALTER TABLE', 'CREATE TRIGGER') EXECUTE FUNCTION public.reject_repeated_migration();`)
    try {
      await initializeNotifboxSchema(query, "browser_client", "owner")
    } finally {
      await pg.exec("DROP EVENT TRIGGER reject_repeated_migration; DROP FUNCTION public.reject_repeated_migration();")
    }
  })

  it("installs deadline reminders when upgrading the production assignee-push schema", async () => {
    await pg.exec("BEGIN")
    try {
      await pg.exec(`DELETE FROM notifbox_private.schema_versions WHERE version NOT IN (3, 5);
        DROP FUNCTION notifbox_private.publish_deadline_reminders(TEXT, TIMESTAMPTZ);`)
      await initializeNotifboxSchema(query, "browser_client", "owner")
      expect(await query(`SELECT version FROM notifbox_private.schema_versions
        WHERE browser_role = 'browser_client' ORDER BY version`)).toEqual([3, 4, 5, 6, 7, 8].map(version => ({ version })))
      expect(await query(`SELECT notifbox_private.publish_deadline_reminders('owner', now()) AS published`))
        .toEqual([{ published: 0 }])
    } finally {
      await pg.exec("ROLLBACK")
    }
  })

  it("refreshes the version 7 assignment trigger for Website stages and categories", async () => {
    await pg.exec("BEGIN")
    try {
      await pg.exec(`DELETE FROM notifbox_private.schema_versions WHERE version = 8;
        CREATE OR REPLACE FUNCTION notifbox_private.record_assignment_status_change()
        RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$ BEGIN RETURN NEW; END $$;`)
      await initializeNotifboxSchema(query, "browser_client", "owner")
      expect(await query(`SELECT version FROM notifbox_private.schema_versions WHERE version = 8 AND browser_role = 'browser_client'`))
        .toEqual([{ version: 8 }])
      await pg.exec(`
        SELECT set_config('absoluterevision.assignment_mutation', 'on', TRUE);
        SELECT set_config('absoluterevision.assignment_actor', 'owner', TRUE);
        INSERT INTO team_memberships VALUES (1, 'owner');
        INSERT INTO assignments (id, team_id, status, category, progress_stage)
          VALUES (101, 1, 'ongoing', 'website', 'requirements-review');
        UPDATE assignments SET category = 'Website' WHERE id = 101;
        UPDATE assignments SET progress_stage = 'testing-qa' WHERE id = 101;
      `)
      const events = await createInboxAdapter(query).listInbox({ workspaceId: "intake/owner", recipientId: "owner" })
      expect(events.filter(event => event.type === "assignment.details-changed")).toHaveLength(0)
      expect(events).toContainEqual(expect.objectContaining({
        type: "assignment.progress-changed", body: "Progress: Requirements Review → Testing & QA",
      }))
    } finally {
      await pg.exec("ROLLBACK")
    }
  })

  it("dispatches private assignment pushes with origin isolation, leases and retries", async () => {
    const origin = "https://app.example.test"
    const endpoint = "https://fcm.googleapis.com/fcm/send/test-device"
    const publicKey = "configured-public-key"
    const p256dh = Buffer.concat([Buffer.from([4]), Buffer.alloc(64)]).toString("base64url")
    const auth = Buffer.alloc(16).toString("base64url")
    await query(`INSERT INTO notifbox_private.push_devices
      (workspace_id, recipient_id, origin, vapid_public_key, endpoint, p256dh, auth)
      VALUES ('intake/owner', 'owner', $1, $2, $3, $4, $5)`, [origin, publicKey, endpoint, p256dh, auth])
    await trustedAssignmentMutation(`
      INSERT INTO team_memberships VALUES (1, 'owner'), (1, 'actor'), (2, 'outsider');
      INSERT INTO assignments (id, team_id, status, notes) VALUES (101, 1, 'ongoing', 'Private notes');
      UPDATE assignments SET status = 'completed' WHERE id = 101;
    `)
    const send = vi.fn()
      .mockResolvedValueOnce({ status: 429, headers: new Headers({ "retry-after": "0" }) })
      .mockResolvedValueOnce({ status: 201, headers: new Headers() })
    const config = { origin, publicKey, send }
    const dispatch = (dispatchConfig = config, actorId = "actor") =>
      createPushDrain(dispatchConfig, "owner", { assignmentId: 101, actorId }, query).dispatch({ limit: 1 })
    await expect(dispatch({ ...config, origin: "https://preview.example.test" })).resolves.toMatchObject({ claimed: 0 })
    await expect(dispatch(config, "outsider")).resolves.toMatchObject({ claimed: 0 })
    expect(send).not.toHaveBeenCalled()
    await expect(dispatch()).resolves.toMatchObject({ retry: 1 })
    await expect(dispatch()).resolves.toMatchObject({ sent: 1 })
    await expect(dispatch()).resolves.toMatchObject({ claimed: 0 })
    expect(send).toHaveBeenCalledTimes(2)
    expect(send).toHaveBeenCalledWith({ endpoint, keys: { p256dh, auth } }, {
      notifbox: 1, id: expect.any(String), title: "Assignment status changed",
      body: "An assignment moved to a different status.", path: "/assignments/101",
    })

    await pg.exec(`
      INSERT INTO client_submissions (id, owner_user_id) VALUES ('00000000-0000-4000-8000-000000000001', 'owner');
      INSERT INTO client_submission_files VALUES ('00000000-0000-4000-8000-000000000001', 1, 'ready');
      SELECT notifbox_private.publish_submission_ready('00000000-0000-4000-8000-000000000001', 'owner');
      SELECT notifbox_private.publish_notification('intake/owner', 'generic-event', 'app.test', 'Generic alert', '', ARRAY['owner']);
    `)
    send.mockResolvedValue({ status: 201, headers: new Headers() })
    await expect(createPushDrain(config, "owner", {}, query).dispatch({ limit: 2 })).resolves.toMatchObject({ sent: 2 })
    expect(send.mock.calls.slice(2).map(([, payload]) => payload.path)).toEqual(["/client-submissions", "/notifications"])
    expect(send.mock.calls.slice(2).map(([, payload]) => [payload.title, payload.body])).toEqual([
      ["New client submission", "A submission is ready for review."],
      ["Absolute Revision", "You have a new notification."],
    ])

    await trustedAssignmentMutation(`
      SELECT set_config('absoluterevision.assignment_actor', 'owner', TRUE);
      INSERT INTO assignments (id, team_id, user_id, assignee_user_id, status, title, notes, due_date)
      VALUES (103, 1, 'owner', 'owner', 'not-started', 'Private assignment', 'Private brief', '2027-02-03');
    `)
    await expect(createPushDrain(config, "owner", {}, query).dispatch({ limit: 1 })).resolves.toMatchObject({ sent: 1 })
    expect(send).toHaveBeenLastCalledWith(expect.anything(), {
      notifbox: 1, id: expect.any(String), title: "New assignment",
      body: "An assignment was added to your team.", path: "/assignments/103",
    })
    expect(await query("SELECT id FROM assignment_email_private.deliveries WHERE assignment_id = 103")).toEqual([])
  })

  it("records only owner-visible status transitions from assignment writes", async () => {
    await trustedAssignmentMutation(`
      INSERT INTO team_memberships VALUES (1, 'owner'), (2, 'other');
      INSERT INTO assignments (id, team_id, status) VALUES
        (101, 1, 'not-started'), (102, 2, 'not-started'), (103, 1, 'done');
      UPDATE assignments SET status = 'not-started' WHERE id = 101;
      UPDATE assignments SET status = 'ongoing' WHERE id IN (101, 102);
      UPDATE assignments SET status = 'completed' WHERE id IN (101, 103);
      UPDATE assignments SET status = 'ongoing' WHERE id = 101;
    `)
    const inbox = createInboxAdapter(query)
    const scope = { workspaceId: "intake/owner", recipientId: "owner" }
    const events = await inbox.listInbox(scope)
    expect(events.map((item) => item.body)).toEqual(["Status: Completed → Ongoing", "Status: Ongoing → Completed", "Status: Not Started → Ongoing"])
    expect(events.map((item) => item.title)).toEqual(["Research brief", "Research brief", "Research brief"])
    expect(events.every((item) => item.type === "assignment.status-changed"
      && /^assignment\.status-changed:101:[\da-f-]+$/.test(item.eventKey))).toBe(true)
    expect(new Set(events.map((item) => item.eventKey)).size).toBe(3)
    expect(await inbox.getUnreadCount({ ...scope, recipientId: "other" })).toBe(0)

    await pg.exec(`BEGIN;
      SELECT set_config('absoluterevision.assignment_mutation', 'on', TRUE);
      UPDATE assignments SET status = 'completed' WHERE id = 101; ROLLBACK`)
    expect(await inbox.listInbox(scope)).toEqual(events)

    await pg.exec("DELETE FROM team_memberships WHERE team_id = 1 AND user_id = 'owner'")
    expect(await inbox.listInbox(scope)).toEqual([])
    expect(await inbox.getUnreadCount(scope)).toBe(0)
    expect(await inbox.markRead({ ...scope, notificationId: events[0].id })).toBe(false)
  })

  it("serves progress changes, combined changes, and titles for existing status notifications", async () => {
    await trustedAssignmentMutation(`
      INSERT INTO team_memberships VALUES (1, 'owner'), (2, 'other');
      INSERT INTO assignments (id, team_id, status, category, progress_stage) VALUES
        (101, 1, 'not-started', 'Design', 'concept-development'), (102, 2, 'ongoing', 'Assignment', 'brief-analysis');
      SELECT notifbox_private.publish_notification(
        'intake/owner', 'assignment.status-changed:101:legacy', 'assignment.status-changed',
        'Assignment status changed', 'Not Started', ARRAY['owner']
      );
      UPDATE notifbox_private.notifications SET source_assignment_id = 101, source_assignment_team_id = 1;
      UPDATE assignments SET progress_stage = 'concept-development' WHERE id = 101;
      UPDATE assignments SET progress_stage = 'draft-design', status = 'ongoing' WHERE id = 101;
      UPDATE assignments SET progress_stage = 'grammar-check' WHERE id = 102;
      UPDATE assignments SET progress_stage = 'main-design', title = 'New design brief' WHERE id = 101;
    `)
    const inbox = createInboxAdapter(query)
    const scope = { workspaceId: "intake/owner", recipientId: "owner" }
    const events = await inbox.listInbox(scope)
    expect(events).toMatchObject([
      {
        type: "assignment.progress-changed", title: "New design brief",
        body: "Progress: Draft Design → Main Design\nTitle: Research brief → New design brief",
        eventKey: expect.stringMatching(/^assignment\.progress-changed:101:/),
      },
      { type: "assignment.status-changed", title: "New design brief", body: "Status: Not Started → Ongoing\nProgress: Concept Development → Draft Design" },
      { type: "assignment.status-changed", title: "New design brief", body: "Not Started" },
    ])
    expect(await inbox.getUnreadCount(scope)).toBe(3)
  })

  it("records one details alert per update and limits the historical data to the owner's teams", async () => {
    await trustedAssignmentMutation(`
      INSERT INTO team_memberships VALUES (1, 'owner'), (2, 'other');
      INSERT INTO assignments (id, team_id, status, title, category, progress_stage) VALUES
        (101, 1, 'ongoing', 'Original', 'writing', 'brief-analysis'),
        (102, 2, 'not-started', 'Restricted title', 'Assignment', 'brief-analysis');
      UPDATE assignments SET category = 'Copywriting', assignee_user_id = 'owner' WHERE id = 101;
      UPDATE assignments SET updated_at = NOW(), title = 'Original' WHERE id = 101;
      UPDATE assignments SET notes = 'intake notes' WHERE id = 102;
      UPDATE assignments SET title = 'Revised', notes = 'private discussion', category = 'Assignment',
        due_date = '2026-12-18', due_time = '13:45', priority = 'high', assignee_user_id = 'new-assignee'
      WHERE id = 101;
      UPDATE assignments SET due_time = '16:30', status = 'completed', progress_stage = 'final-review' WHERE id = 101;
      UPDATE assignments SET team_id = 1, title = 'Shared title', status = 'ongoing' WHERE id = 102;
    `)
    const inbox = createInboxAdapter(query)
    const scope = { workspaceId: "intake/owner", recipientId: "owner" }
    const events = await inbox.listInbox(scope)
    expect(events).toMatchObject([
      {
        type: "assignment.details-changed", title: "Shared title",
        body: "Updated: Team",
      },
      {
        type: "assignment.status-changed", title: "Revised",
        body: "Status: Ongoing → Completed\nProgress: Brief Analysis → Final Review\nDeadline: 2026-12-18 13:45 → 2026-12-18 16:30",
      },
      {
        type: "assignment.reassigned", title: "Revised",
        body: "Title: Original → Revised\nDeadline: No deadline → 2026-12-18 13:45\nUpdated: Assignee, Type, Priority, Notes",
        eventKey: expect.stringMatching(/^assignment\.reassigned:101:/),
      },
    ])
    expect(await inbox.getUnreadCount(scope)).toBe(3)
  })

  it("leaves the browser role without effective store or routine access", async () => {
    const rows = await query<{ schema: boolean; notifications: boolean; publish: boolean }>(`SELECT
      has_schema_privilege('browser_client', 'notifbox_private', 'USAGE') AS schema,
      has_table_privilege('browser_client', 'notifbox_private.notifications', 'SELECT,INSERT,UPDATE,DELETE') AS notifications,
      has_function_privilege('browser_client', 'notifbox_private.publish_notification(text,text,text,text,text,text[],uuid)', 'EXECUTE') AS publish`)
    expect(rows[0]).toEqual({ schema: false, notifications: false, publish: false })
  })

  it("denies direct browser assignment updates and forged team memberships", async () => {
    await pg.exec(`
      INSERT INTO team_memberships VALUES (1, 'owner');
      INSERT INTO assignments (id, team_id, status) VALUES (101, 1, 'not-started');
      SET ROLE browser_client;
    `)
    try {
      await pg.exec("SELECT set_config('absoluterevision.assignment_mutation', 'on', FALSE)")
      await expect(pg.exec("UPDATE assignments SET status = 'ongoing' WHERE id = 101"))
        .rejects.toMatchObject({ code: "42501" })
      await expect(pg.exec("INSERT INTO team_memberships VALUES (1, 'browser_client')"))
        .rejects.toMatchObject({ code: "42501" })
    } finally {
      await pg.exec("RESET ROLE; RESET absoluterevision.assignment_mutation")
    }
    expect(await createInboxAdapter(query).getUnreadCount({ workspaceId: "intake/owner", recipientId: "owner" })).toBe(0)
  })


  it("preserves the original message and audience when publication is retried", async () => {
    const server = createNotifboxServer({ adapter: createInboxAdapter(query) })
    const original = await server.publish({
      workspaceId: "intake/owner", recipientIds: ["owner"], eventKey: "stable-event",
      type: "submission.ready", title: "Original", body: "original body",
    })
    const replay = await server.publish({
      workspaceId: "intake/owner", recipientIds: ["other"], eventKey: "stable-event",
      type: "changed", title: "Replacement", body: "replacement body",
    })

    expect(replay).toEqual(original)
    expect(await server.listInbox({ workspaceId: "intake/owner", recipientId: "owner" })).toEqual([original])
    expect(await server.listInbox({ workspaceId: "intake/owner", recipientId: "other" })).toEqual([])
  })

  it("isolates read and dismissal state by workspace and recipient", async () => {
    const server = createNotifboxServer({ adapter: createInboxAdapter(query) })
    const one = await server.publish({
      workspaceId: "workspace-a", recipientIds: ["owner", "other"], eventKey: "same-key",
      type: "test", title: "A",
    })
    const two = await server.publish({
      workspaceId: "workspace-b", recipientIds: ["owner"], eventKey: "same-key",
      type: "test", title: "B",
    })

    expect(await server.markRead({ workspaceId: "workspace-a", recipientId: "owner", notificationId: one.id })).toBe(true)
    expect(await server.getUnreadCount({ workspaceId: "workspace-a", recipientId: "owner" })).toBe(0)
    expect(await server.getUnreadCount({ workspaceId: "workspace-a", recipientId: "other" })).toBe(1)
    expect(await server.dismiss({ workspaceId: "workspace-a", recipientId: "owner", notificationId: two.id })).toBe(false)
    expect(await server.getUnreadCount({ workspaceId: "workspace-b", recipientId: "owner" })).toBe(1)
  })
})

describe("Notifbox Fetch handler and Node bridge", () => {
  it("serves the package GET/POST contract for the resolved owner scope", async () => {
    const server = createNotifboxServer({ adapter: createInboxAdapter(query) })
    const notification = await server.publish({
      workspaceId: "intake/owner", recipientIds: ["owner"], eventKey: "handler-event",
      type: "submission.ready", title: "New client submission",
    })
    const handler = createNotificationsFetchHandler({
      adapter: createInboxAdapter(query),
      resolveScope: () => ({ workspaceId: "intake/owner", recipientId: "owner" }),
    })

    const page = await handler(new Request("https://example.test/api/notifications?view=page&limit=10"))
    expect(page.status).toBe(200)
    await expect(page.json()).resolves.toMatchObject({ items: [{ id: notification.id }], nextCursor: null })

    const marked = await handler(new Request("https://example.test/api/notifications", {
      method: "POST", headers: { "content-type": "application/json", origin: "https://example.test" },
      body: JSON.stringify({ action: "markRead", notificationId: notification.id }),
    }))
    expect(marked.status).toBe(200)
    await expect(marked.json()).resolves.toBe(true)
  })

  it("preserves query, Origin, and both parsed and streamed JSON bodies", async () => {
    const parsed = await toNotificationsFetchRequest({
      method: "POST", url: "/api/notifications?view=page", headers: { host: "example.test", origin: "https://example.test" },
      body: { action: "markAllRead" },
    } as ApiRequest)
    expect(parsed.url).toBe("http://example.test/api/notifications?view=page")
    expect(parsed.headers.get("origin")).toBe("https://example.test")
    expect(parsed.headers.get("content-type")).toBe("application/json")
    await expect(parsed.json()).resolves.toEqual({ action: "markAllRead" })

    const streamed = Readable.from([JSON.stringify({ action: "markAllRead" })]) as ApiRequest
    Object.assign(streamed, {
      method: "POST", url: "/api/notifications", headers: {
        host: "example.test", origin: "http://example.test", "content-type": "application/json",
      },
    })
    const request = await toNotificationsFetchRequest(streamed)
    await expect(request.json()).resolves.toEqual({ action: "markAllRead" })
  })
})
