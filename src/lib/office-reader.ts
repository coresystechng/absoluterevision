import JSZip from "jszip"

const drawingNs = "http://schemas.openxmlformats.org/drawingml/2006/main"
const officeRelNs = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
const presentationNs = "http://schemas.openxmlformats.org/presentationml/2006/main"

// Check central-directory sizes before decompressing untrusted Office archives.
// ZIP64 and encrypted archives are intentionally unsupported by this reader.
export function validateOfficeArchive(buffer: ArrayBuffer) {
  const view = new DataView(buffer)
  let end = buffer.byteLength - 22
  for (; end >= Math.max(0, buffer.byteLength - 65557); end--) {
    if (view.getUint32(end, true) === 0x06054b50 && end + 22 + view.getUint16(end + 20, true) === buffer.byteLength) break
  }
  if (end < 0 || end < buffer.byteLength - 65557) throw new Error("This Office file is damaged or encrypted.")
  const count = view.getUint16(end + 10, true)
  let offset = view.getUint32(end + 16, true)
  let total = 0
  if (count > 2000 || view.getUint16(end + 4, true) !== 0 || view.getUint16(end + 6, true) !== 0) throw new Error("This Office file is too complex to preview.")
  for (let i = 0; i < count; i++) {
    if (offset + 46 > end || view.getUint32(offset, true) !== 0x02014b50) throw new Error("This Office file is damaged.")
    const size = view.getUint32(offset + 24, true)
    total += size
    if (size > 25 * 1024 * 1024 || total > 100 * 1024 * 1024 || (view.getUint16(offset + 8, true) & 1)) throw new Error("This Office file is too large or encrypted. Download it to open it.")
    offset += 46 + view.getUint16(offset + 28, true) + view.getUint16(offset + 30, true) + view.getUint16(offset + 32, true)
  }
  if (offset !== end) throw new Error("This Office archive format is not supported.")
}

function xml(text: string) {
  if (/<!DOCTYPE/i.test(text)) throw new Error("This document contains unsupported XML.")
  const result = new DOMParser().parseFromString(text, "application/xml")
  if (result.querySelector("parsererror")) throw new Error("This Office file is damaged.")
  return result
}

export async function loadOfficeArchive(buffer: ArrayBuffer) {
  validateOfficeArchive(buffer)
  const zip = await JSZip.loadAsync(buffer)
  let expandedBytes = 0
  // ZIP directory sizes can be forged. Also enforce limits on actual output,
  // stopping decompression without retaining expanded copies of every entry.
  for (const entry of Object.values(zip.files).filter((entry) => !entry.dir)) {
    await new Promise<void>((resolve, reject) => {
      let entryBytes = 0
      // JSZip documents this public API, but its current TypeScript declarations
      // only expose internal streams on archives, not individual entries.
      const stream = (entry as JSZip.JSZipObject & {
        internalStream: (type: "uint8array") => JSZip.JSZipStreamHelper<Uint8Array>
      }).internalStream("uint8array")
      stream.on("data", (chunk) => {
        entryBytes += chunk.length
        expandedBytes += chunk.length
        if (entryBytes > 25 * 1024 * 1024 || expandedBytes > 100 * 1024 * 1024) {
          stream.pause()
          reject(new Error("This Office file is too large to preview. Download it to open it."))
        }
      }).on("error", reject).on("end", resolve).resume()
    })
  }
  // Remote resources are never fetched by the reader. Hyperlinks can exist in
  // documents, but navigation is blocked in the sandboxed Word frame.
  for (const entry of Object.values(zip.files).filter((entry) => entry.name.endsWith(".rels"))) {
    const relations = xml(await entry.async("string"))
    for (const relation of Array.from(relations.getElementsByTagNameNS("*", "Relationship"))) {
      if (relation.getAttribute("TargetMode") === "External" && !relation.getAttribute("Type")?.endsWith("/hyperlink")) {
        throw new Error("This document uses linked external resources. Download it to view those resources.")
      }
    }
  }
  return zip
}

function resolvePart(base: string, target: string) {
  const path = target.startsWith("/") ? target.slice(1) : `${base.slice(0, base.lastIndexOf("/") + 1)}${target}`
  const parts: string[] = []
  for (const part of path.split("/")) {
    if (part === "..") parts.pop()
    else if (part && part !== ".") parts.push(part)
  }
  return parts.join("/")
}

async function relationships(zip: JSZip, part: string) {
  const slash = part.lastIndexOf("/")
  const file = zip.file(`${part.slice(0, slash + 1)}_rels/${part.slice(slash + 1)}.rels`)
  const map = new Map<string, string>()
  if (file) for (const rel of Array.from(xml(await file.async("string")).getElementsByTagNameNS("*", "Relationship"))) {
    if (rel.getAttribute("TargetMode") !== "External") map.set(rel.getAttribute("Id") ?? "", resolvePart(part, rel.getAttribute("Target") ?? ""))
  }
  return map
}

export type SlideBlock = { kind: "text"; text: string } | { kind: "image"; url: string; alt: string }
export type ReadingSlide = { blocks: SlideBlock[] }

export async function readPresentation(buffer: ArrayBuffer): Promise<ReadingSlide[]> {
  const zip = await loadOfficeArchive(buffer)
  const presentation = zip.file("ppt/presentation.xml")
  if (!presentation) throw new Error("This is not a valid PowerPoint file.")
  const rels = await relationships(zip, "ppt/presentation.xml")
  const ids = Array.from(xml(await presentation.async("string")).getElementsByTagNameNS(presentationNs, "sldId"))
  if (!ids.length || ids.length > 300) throw new Error("The reader supports presentations with 1–300 slides.")
  const slides: ReadingSlide[] = []
  for (const id of ids) {
    const path = rels.get(id.getAttributeNS(officeRelNs, "id") ?? "")
    const file = path && zip.file(path)
    if (!file || !path) throw new Error("A slide is missing from this presentation.")
    const doc = xml(await file.async("string"))
    const slideRels = await relationships(zip, path)
    const blocks: SlideBlock[] = []
    const tree = doc.getElementsByTagNameNS(presentationNs, "spTree")[0]
    const walk = async (element: Element) => {
      if (element.namespaceURI === drawingNs && element.localName === "p") {
        const text = Array.from(element.getElementsByTagNameNS(drawingNs, "t")).map((node) => node.textContent ?? "").join("")
        if (text.trim()) blocks.push({ kind: "text", text })
        return
      }
      if (element.namespaceURI === presentationNs && element.localName === "pic") {
        const blip = element.getElementsByTagNameNS(drawingNs, "blip")[0]
        const imagePath = slideRels.get(blip?.getAttributeNS(officeRelNs, "embed") ?? "")
        const image = imagePath && zip.file(imagePath)
        const ext = imagePath?.split(".").pop()?.toLowerCase()
        // Only inert raster images are embedded; SVG and embedded objects are not executed.
        if (image && ext && ["png", "jpg", "jpeg", "gif", "webp"].includes(ext)) {
          blocks.push({ kind: "image", url: `data:image/${ext === "jpg" ? "jpeg" : ext};base64,${await image.async("base64")}`, alt: element.getElementsByTagNameNS(presentationNs, "cNvPr")[0]?.getAttribute("descr") || "Slide image" })
        }
        return
      }
      for (const child of Array.from(element.children)) await walk(child)
    }
    if (tree) await walk(tree)
    slides.push({ blocks })
  }
  return slides
}
