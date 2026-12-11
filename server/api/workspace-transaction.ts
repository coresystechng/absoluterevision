import { Pool } from "@neondatabase/serverless"

export type WorkspaceQuery = <T>(statement: string, params?: readonly unknown[]) => Promise<T[]>

export async function withWorkspaceTransaction<T>(work: (query: WorkspaceQuery) => Promise<T>) {
  const pool = new Pool({ connectionString: process.env.NEON_DATABASE_URL, max: 1 })
  try {
    const client = await pool.connect()
    try {
      await client.query("BEGIN")
      const query: WorkspaceQuery = async (sql, params = []) => (await client.query(sql, [...params])).rows
      const result = await work(query)
      await client.query("COMMIT")
      return result
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined)
      throw error
    } finally {
      client.release()
    }
  } finally {
    await pool.end()
  }
}
