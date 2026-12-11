// Fail before Vercel switches the preview alias or any application migration runs.
if (process.env.VERCEL_ENV === "preview") {
  const endpoint = process.env.ABREV_PREVIEW_NEON_ENDPOINT?.trim()
  if (!endpoint || !/^ep-[a-z0-9-]+$/.test(endpoint)) {
    throw new Error("Set ABREV_PREVIEW_NEON_ENDPOINT to the verified isolated preview compute ID.")
  }
  for (const key of ["NEON_DATABASE_URL", "VITE_NEON_BROWSER_URL"]) {
    let hostname
    try { hostname = new URL(process.env[key]).hostname } catch { /* report only the variable name */ }
    const hostId = hostname?.split(".")[0].replace(/-pooler$/, "")
    if (!hostname?.endsWith(".neon.tech") || hostId !== endpoint) {
      throw new Error(`${key} must use the isolated preview Neon compute. No migration has run.`)
    }
  }
}
