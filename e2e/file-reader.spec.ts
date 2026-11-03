import { expect, test } from "@playwright/test"
import JSZip from "jszip"

async function officeFile(format: "docx" | "pptx") {
  const zip = new JSZip()
  if (format === "docx") {
    zip.file("[Content_Types].xml", '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
    zip.file("_rels/.rels", '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>')
    zip.file("word/document.xml", '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Word reader sample</w:t></w:r></w:p><w:sectPr><w:pgSz w:w="12240" w:h="15840"/></w:sectPr></w:body></w:document>')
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
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ]
  const content = "BT /F1 24 Tf 50 700 Td (PDF reader sample) Tj ET"
  objects.push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`)
  let body = "%PDF-1.4\n"
  const offsets = [0]
  objects.forEach((object, index) => { offsets.push(body.length); body += `${index + 1} 0 obj\n${object}\nendobj\n` })
  const xref = body.length
  body += `xref\n0 6\n0000000000 65535 f \n${offsets.slice(1).map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Root 1 0 R /Size 6 >>\nstartxref\n${xref}\n%%EOF`
  return Buffer.from(body)
}

for (const format of ["pdf", "docx", "pptx"] as const) test(`reads ${format} in the browser`, async ({ page }, testInfo) => {
  const errors: string[] = []
  page.on("pageerror", (error) => errors.push(error.message))
  const bytes = format === "pdf" ? pdfFile() : await officeFile(format)
  // Exercise the real reader, worker, parsers, dialog and styles. Only the
  // application bootstrap and authenticated file-fetch boundary are fixtures.
  await page.route("**/src/main.tsx*", (route) => route.fulfill({ contentType: "application/javascript", body: `
    import React from '/node_modules/.vite/deps/react.js';
    import ReactDOM from '/node_modules/.vite/deps/react-dom_client.js';
    import FileReader from '/src/components/FileReader.tsx';
    import '/src/styles/globals.css';
    ReactDOM.createRoot(document.getElementById('root')).render(React.createElement(FileReader, { file: { id: 1, name: 'Sample.${format}', sizeBytes: ${bytes.length} }, userId: 'reader', onClose: () => {} }));
  ` }))
  await page.route("**/src/api/assignment-files.ts*", (route) => route.fulfill({ contentType: "application/javascript", body: `export const readAssignmentFile = async (userId, fileId, signal) => (await fetch('/fixture-document', { signal })).arrayBuffer();` }))
  await page.route("**/fixture-document", (route) => route.fulfill({ contentType: "application/octet-stream", body: bytes }))
  await page.goto("/dashboard")
  await expect(page.getByRole("dialog")).toBeVisible()
  if (format === "docx") {
    await expect(page.frameLocator('iframe[title="Word document"]').getByText("Word reader sample")).toBeVisible()
    expect(await page.locator('iframe[title="Word document"]').getAttribute("sandbox")).toBe("allow-same-origin")
  } else if (format === "pdf") {
    await expect(page.getByText("Page 1 of 1")).toBeVisible()
    await expect(page.locator(".textLayer").getByText("PDF reader sample")).toBeVisible()
    expect(await page.locator('canvas[aria-label="Page 1"]').evaluate((canvas) => canvas.height)).toBeGreaterThan(0)
  } else await expect(page.getByText("Presentation reader sample")).toBeVisible()
  await page.getByRole("button", { name: "Zoom in" }).click()
  await expect(page.getByText("125%")).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false)
  await page.screenshot({ path: testInfo.outputPath(`${format}-reader.png`) })
  expect(errors).toEqual([])
})
