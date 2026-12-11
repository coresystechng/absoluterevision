import { Readable, Transform } from "node:stream"
import { pipeline } from "node:stream/promises"
import { getReaderFormat, maxReaderBytes } from "../../shared/file-reader.js"
import { getDropboxFileContent, getOwnerAccessToken } from "./dropbox.js"
import { HttpError, type ApiResponse } from "./http.js"

export async function sendFilePreview(res: ApiResponse, file: { name: string; sizeBytes: number; providerFileId: string }) {
  if (!getReaderFormat(file.name)) throw new HttpError(415, "The reader supports PDF, DOCX, PPTX, and TXT files.")
  if (file.sizeBytes > maxReaderBytes) throw new HttpError(413, "The reader supports files up to 25 MB. Download this file to open it.")

  const controller = new AbortController()
  const disconnect = () => { if (!res.writableFinished) controller.abort() }
  res.on("close", disconnect)
  res.setHeader("Cache-Control", "private, no-store")
  try {
    const content = await getDropboxFileContent(await getOwnerAccessToken(), file.providerFileId, controller.signal)
    if (Number(content.headers.get("content-length")) > maxReaderBytes) {
      await content.body?.cancel()
      throw new HttpError(413, "This file is too large to read in the app.")
    }
    if (!content.body) throw new HttpError(502, "The file could not be loaded.")

    // The client parses these bytes. The browser never navigates to the uploaded content.
    res.setHeader("Content-Type", "application/octet-stream")
    res.setHeader("Content-Disposition", "attachment")
    res.setHeader("X-Content-Type-Options", "nosniff")
    let bytes = 0
    const limit = new Transform({ transform(chunk: Buffer, _encoding, callback) {
      bytes += chunk.length
      callback(bytes > maxReaderBytes ? new Error("Reader size limit exceeded") : null, chunk)
    } })
    await pipeline(Readable.fromWeb(content.body as Parameters<typeof Readable.fromWeb>[0]), limit, res)
  } catch (error) {
    if (res.destroyed) return
    if (!res.headersSent) throw error
    res.destroy()
  } finally {
    controller.abort()
    res.off("close", disconnect)
  }
}
