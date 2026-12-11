import { readFile } from "node:fs/promises"
import { expect, test, type Page } from "@playwright/test"
import JSZip from "jszip"

async function officeFile(format: "docx" | "pptx") {
  const zip = new JSZip()
  if (format === "docx") {
    zip.file("[Content_Types].xml", '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
    zip.file("_rels/.rels", '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>')
    zip.file("word/document.xml", `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Word reader sample</w:t></w:r></w:p>${'<w:p><w:r><w:t>Continuous Word paragraph.</w:t></w:r></w:p>'.repeat(80)}<w:p><w:r><w:t>End of Word document</w:t></w:r></w:p><w:sectPr><w:pgSz w:w="12240" w:h="15840"/></w:sectPr></w:body></w:document>`)
  } else {
    zip.file("ppt/presentation.xml", '<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><p:sldIdLst><p:sldId r:id="slide"/></p:sldIdLst></p:presentation>')
    zip.file("ppt/_rels/presentation.xml.rels", '<Relationships><Relationship Id="slide" Target="slides/slide1.xml"/></Relationships>')
    zip.file("ppt/slides/slide1.xml", '<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:spTree><p:sp><a:p><a:r><a:t>Presentation reader sample</a:t></a:r></a:p></p:sp></p:spTree></p:sld>')
  }
  return zip.generateAsync({ type: "nodebuffer" })
}

function pdfFile() {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R 4 0 R 5 0 R] /Count 3 >>",
    ...[0, 1, 2].map((index) => `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 6 0 R >> >> /Contents ${7 + index} 0 R >>`),
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ...[1, 2, 3].map((page) => {
      const content = `BT /F1 24 Tf 50 700 Td (PDF reader sample ${page}) Tj ET`
      return `<< /Length ${content.length} >>\nstream\n${content}\nendstream`
    }),
  ]
  let body = "%PDF-1.4\n"
  const offsets = [0]
  objects.forEach((object, index) => { offsets.push(body.length); body += `${index + 1} 0 obj\n${object}\nendobj\n` })
  const xref = body.length
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.slice(1).map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Root 1 0 R /Size ${objects.length + 1} >>\nstartxref\n${xref}\n%%EOF`
  return Buffer.from(body)
}

async function mountReader(page: Page, bytes: Buffer, filename: string) {
  // Exercise the real reader, worker, parsers, dialog and styles. Only the
  // application bootstrap and authenticated file-fetch boundary are fixtures.
  await page.route("**/src/main.tsx*", (route) => route.fulfill({ contentType: "application/javascript", body: `
    import React from '/node_modules/.vite/deps/react.js';
    import ReactDOM from '/node_modules/.vite/deps/react-dom_client.js';
    import FileReader from '/src/components/FileReader.tsx';
    import '/src/styles/globals.css';
    const root = ReactDOM.createRoot(document.getElementById('root'));
    const loadFile = async (signal) => (await fetch('/fixture-document', { signal })).arrayBuffer();
    root.render(React.createElement(FileReader, { file: { name: ${JSON.stringify(filename)}, sizeBytes: ${bytes.length} }, loadFile, onClose: () => root.unmount() }));
  ` }))
  await page.route("**/fixture-document", (route) => route.fulfill({ contentType: "application/octet-stream", body: bytes }))
  await page.goto("/dashboard")
}

for (const format of ["pdf", "docx", "pptx"] as const) test(`reads ${format} in the browser`, async ({ page }, testInfo) => {
  const errors: string[] = []
  page.on("pageerror", (error) => errors.push(error.message))
  const bytes = format === "pdf" ? pdfFile() : format === "pptx" ? await readFile(new URL("./fixtures/pptx-renderer/complex.pptx", import.meta.url)) : await officeFile(format)
  const filename = `Sample-${"long-name-".repeat(12)}.${format}`
  await mountReader(page, bytes, filename)
  const dialog = page.getByRole("dialog")
  await expect(dialog).toBeVisible()
  const title = dialog.getByRole("heading", { name: filename, exact: true })
  await expect(title).toHaveCSS("white-space", "nowrap")
  await expect(title).toHaveCSS("text-overflow", "ellipsis")
  if (testInfo.project.name === "mobile-chromium") {
    const bounds = await dialog.boundingBox()
    const viewport = page.viewportSize()
    expect(bounds).toMatchObject({ x: 0, y: 0, ...viewport })
    expect(await dialog.getByRole("button", { name: "Close" }).boundingBox()).toMatchObject({ width: 44, height: 44 })
  }
  if (format === "docx") {
    await expect(page.frameLocator('iframe[title="Word document"]').getByText("Word reader sample")).toBeVisible()
    expect(await page.locator('iframe[title="Word document"]').getAttribute("sandbox")).toBe("allow-same-origin")
    await page.frameLocator('iframe[title="Word document"]').getByText("End of Word document").scrollIntoViewIfNeeded()
    expect(await page.getByRole("region", { name: "Document content" }).evaluate((element) => element.scrollTop)).toBeGreaterThan(0)
    expect(await page.locator('iframe[title="Word document"]').evaluate((frame) => frame.contentWindow?.scrollY)).toBe(0)
  } else if (format === "pdf") {
    await expect(page.getByRole("heading", { name: "Page 1 of 3", exact: true })).toBeVisible()
    await expect(page.locator(".textLayer").getByText("PDF reader sample 1")).toBeVisible()
    expect(await page.locator('canvas[aria-label="Page 1"]').evaluate((canvas) => canvas.height)).toBeGreaterThan(0)
    await expect(page.getByRole("button", { name: "Next page" })).toHaveCount(0)
    await page.getByRole("heading", { name: "Page 3 of 3", exact: true }).scrollIntoViewIfNeeded()
    await expect(page.locator(".textLayer").getByText("PDF reader sample 3")).toBeVisible()
    expect(await page.getByRole("region", { name: "Document content" }).evaluate((element) => element.scrollTop)).toBeGreaterThan(0)
  } else {
    await expect(page.getByRole("region", { name: "Presentation slides" })).toHaveAttribute("aria-busy", "false")
    await expect(page.locator('[data-slide-index="0"]')).toBeVisible()
    await expect(page.getByRole("region", { name: "Presentation slides" }).locator("canvas").first()).toBeVisible()
    await page.getByRole("button", { name: "Text view", exact: true }).click()
    await expect(page.getByRole("article").first()).toBeVisible()
    await page.getByRole("button", { name: "Slides", exact: true }).click()
    await expect(page.getByRole("region", { name: "Presentation slides" })).toHaveAttribute("aria-busy", "false")
  }
  await page.getByRole("button", { name: "Zoom in" }).click()
  await expect(page.getByText("125%")).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false)
  await page.screenshot({ path: testInfo.outputPath(`${format}-reader.png`) })
  await page.getByRole("button", { name: "Close", exact: true }).click()
  await expect(page.getByRole("dialog")).toHaveCount(0)
  expect(errors).toEqual([])
})

for (const fixture of ["embedded-font", "image-crop", "table"]) test(`renders representative PPTX: ${fixture}`, async ({ page }, testInfo) => {
  const errors: string[] = []
  const externalRequests: string[] = []
  page.on("pageerror", (error) => errors.push(error.message))
  page.on("request", (request) => { if (/^https?:/.test(request.url()) && new URL(request.url()).hostname !== "127.0.0.1") externalRequests.push(request.url()) })
  await mountReader(page, await readFile(new URL(`./fixtures/pptx-renderer/${fixture}.pptx`, import.meta.url)), `${fixture}.pptx`)
  const visual = page.getByRole("region", { name: "Presentation slides" })
  await expect(visual).toHaveAttribute("aria-busy", "false")
  await expect(visual.locator('[data-slide-index="0"]')).toBeVisible()
  await expect(visual).not.toHaveText("")
  if (fixture === "image-crop") await expect(visual.locator("img").first()).toBeVisible()
  if (fixture === "table") await expect(visual.locator("table").first()).toBeVisible()
  if (fixture === "embedded-font") {
    await expect.poll(() => page.evaluate(() => Array.from(document.fonts).filter((font) => font.family.startsWith("__pptx_embedded_") && font.status === "loaded").length)).toBeGreaterThan(0)
  }
  await page.getByRole("button", { name: "Zoom in" }).click()
  await expect(page.getByText("125%")).toBeVisible()
  await expect(visual).toHaveAttribute("aria-busy", "false")
  expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false)
  await page.screenshot({ path: testInfo.outputPath(`${fixture}.png`) })
  await page.getByRole("button", { name: "Close", exact: true }).click()
  await expect(page.getByRole("dialog")).toHaveCount(0)
  expect(errors).toEqual([])
  expect(externalRequests).toEqual([])
})
