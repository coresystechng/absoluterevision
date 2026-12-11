export const maxReaderBytes = 25 * 1024 * 1024

export function getReaderFormat(name: string): "pdf" | "docx" | "pptx" | "txt" | null {
  const extension = name.trim().toLowerCase().split(".").pop()
  return extension === "pdf" || extension === "docx" || extension === "pptx" || extension === "txt" ? extension : null
}
