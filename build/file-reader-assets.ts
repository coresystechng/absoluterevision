import fs from "node:fs"
import path from "node:path"
import type { Plugin } from "vite"

// Keep all PDF fonts and decoders on our own origin, in dev and production.
export function fileReaderAssetsPlugin(): Plugin {
  const root = path.resolve("node_modules/pdfjs-dist")
  const folders = ["cmaps", "standard_fonts", "wasm", "iccs"]
  return {
    name: "file-reader-assets",
    configureServer(server) {
      server.middlewares.use("/reader-assets", (req, res, next) => {
        const parts = (req.url ?? "").split("?")[0].split("/").filter(Boolean)
        if (parts.length !== 2 || !folders.includes(parts[0]) || !/^[\w.-]+$/.test(parts[1])) { next(); return }
        const file = path.join(root, ...parts)
        if (!fs.existsSync(file) || !fs.statSync(file).isFile()) { next(); return }
        res.setHeader("Content-Type", file.endsWith(".wasm") ? "application/wasm" : "application/octet-stream")
        fs.createReadStream(file).pipe(res)
      })
    },
    generateBundle() {
      for (const [dependency, license] of [["pdfjs-dist", "LICENSE"], ["docx-preview", "LICENSE"], ["jszip", "LICENSE.markdown"]]) {
        this.emitFile({ type: "asset", fileName: `reader-assets/licenses/${dependency}.txt`, source: fs.readFileSync(path.resolve("node_modules", dependency, license)) })
      }
      const pptxRoot = path.resolve("node_modules/@aiden0z/pptx-renderer")
      const emitPptxNotice = (relative: string) => this.emitFile({ type: "asset", fileName: `reader-assets/licenses/pptx-renderer/${relative}`, source: fs.readFileSync(path.join(pptxRoot, relative)) })
      emitPptxNotice("LICENSE")
      emitPptxNotice("THIRD_PARTY_NOTICES.md")
      emitPptxNotice("scripts/ooxml-geometry/source-manifest.json")
      for (const name of fs.readdirSync(path.join(pptxRoot, "licenses"))) emitPptxNotice(`licenses/${name}`)
      for (const [dependency, files] of [["echarts", ["LICENSE", "NOTICE"]], ["zrender", ["LICENSE"]]] as const) {
        for (const file of files) this.emitFile({ type: "asset", fileName: `reader-assets/licenses/${dependency}/${file}`, source: fs.readFileSync(path.resolve("node_modules", dependency, file)) })
      }
      for (const folder of folders) {
        if (!fs.existsSync(path.join(root, folder))) continue
        for (const name of fs.readdirSync(path.join(root, folder))) {
          const file = path.join(root, folder, name)
          if (fs.statSync(file).isFile()) this.emitFile({ type: "asset", fileName: `reader-assets/${folder}/${name}`, source: fs.readFileSync(file) })
        }
      }
    },
  }
}
