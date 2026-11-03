import { mkdir, writeFile } from "node:fs/promises"

// Pin the official font sources so asset regeneration is reproducible.
const revision = "2e554ff2ea3979b63afe770af6424eb8b9490a74"
const source = `https://raw.githubusercontent.com/vercel/geist-font/${revision}`
const directory = new URL("../public/fonts/", import.meta.url)
await mkdir(directory, { recursive: true })
for (const { path, name } of [
  { path: "fonts/Geist/webfonts/Geist%5Bwght%5D.woff2", name: "geist-sans-variable.woff2" },
  { path: "fonts/GeistSerif/webfonts/GeistSerif-Regular.woff2", name: "geist-serif-regular.woff2" },
  { path: "OFL.txt", name: "geist-OFL.txt" },
]) {
  const response = await fetch(`${source}/${path}`)
  if (!response.ok) throw new Error(`Font asset download failed for ${name}: ${response.status}`)
  await writeFile(new URL(name, directory), Buffer.from(await response.arrayBuffer()))
}
