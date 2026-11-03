import { describe, expect, it } from "vitest"
import JSZip from "jszip"
import { loadOfficeArchive, readPresentation, validateOfficeArchive } from "./office-reader"

async function archive(entries: Record<string, string>) {
  const zip = new JSZip()
  for (const [name, value] of Object.entries(entries)) zip.file(name, value)
  return zip.generateAsync({ type: "arraybuffer" })
}
describe("Office reader", () => {
  it("rejects malformed archives and excessive expanded sizes before decompression", async () => {
    expect(() => validateOfficeArchive(new ArrayBuffer(4))).toThrow()
    const bytes = await archive({ "test.xml": "test" })
    const view = new DataView(bytes)
    for (let i = 0; i < bytes.byteLength - 46; i++) if (view.getUint32(i, true) === 0x02014b50) { view.setUint32(i + 24, 200 * 1024 * 1024, true); break }
    expect(() => validateOfficeArchive(bytes)).toThrow(/too large/)
  })
  it("rejects linked external images", async () => {
    const bytes = await archive({ "word/_rels/document.xml.rels": '<Relationships><Relationship Id="r1" TargetMode="External" Type="image" Target="https://example.com/private" /></Relationships>' })
    await expect(loadOfficeArchive(bytes)).rejects.toThrow(/external resources/)
  })
  it("reads slides in presentation order, keeping markup as inert text", async () => {
    const bytes = await archive({
      "ppt/presentation.xml": '<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><p:sldIdLst><p:sldId r:id="second"/><p:sldId r:id="first"/></p:sldIdLst></p:presentation>',
      "ppt/_rels/presentation.xml.rels": '<Relationships><Relationship Id="first" Target="slides/slide1.xml"/><Relationship Id="second" Target="slides/slide2.xml"/></Relationships>',
      ...Object.fromEntries([1, 2].map((id) => [`ppt/slides/slide${id}.xml`, `<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:spTree><p:sp><a:p><a:r><a:t>Slide ${id} &lt;script&gt;</a:t></a:r></a:p></p:sp></p:spTree></p:sld>`])),
    })
    expect(await readPresentation(bytes)).toEqual([{ blocks: [{ kind: "text", text: "Slide 2 <script>" }] }, { blocks: [{ kind: "text", text: "Slide 1 <script>" }] }])
  })
})
