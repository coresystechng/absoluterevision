import { query } from "./db.js"

export async function getAssignmentActivityActor(userId: string) {
  const [user] = await query<{ name: string }>(
    "SELECT COALESCE(NULLIF(TRIM(display_name), ''), email) AS name FROM users WHERE id = $1",
    [userId],
  )
  return user?.name || "Someone"
}
