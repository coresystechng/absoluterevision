import { readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"

const root = fileURLToPath(new URL("../../", import.meta.url))
function functionFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(directory, entry.name)
    return entry.isDirectory() ? functionFiles(file) : /\.(?:[cm]?js|ts)$/.test(entry.name) ? [file] : []
  })
}

describe("Vercel Hobby deployment routes", () => {
  it("keeps the deployed API within the 12-function budget", () => {
    expect(functionFiles(path.join(root, "api")).length).toBeLessThanOrEqual(12)
  })
  it("routes the file reader through the existing download function", () => {
    const config = JSON.parse(readFileSync(path.join(root, "vercel.json"), "utf8"))
    expect(config.rewrites).toContainEqual({ source: "/api/assignment-files/read", destination: "/api/assignment-files/download?operation=read" })
    expect(functionFiles(path.join(root, "api"))).not.toContain(path.join(root, "api/assignment-files/read.ts"))
  })
})
