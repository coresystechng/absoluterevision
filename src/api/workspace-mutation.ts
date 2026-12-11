import { bearerFetch } from "./notifications"

export async function workspaceMutation<T>(action: string, values: Record<string, unknown> = {}): Promise<T> {
  const response = await bearerFetch("/api/client-submissions?subroute=workspace", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, ...values }),
  })
  const result = await response.json()
  if (!response.ok) throw new Error(result.error || "Workspace change failed.")
  return result.value
}
