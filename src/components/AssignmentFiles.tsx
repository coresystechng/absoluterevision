import { format, parseISO } from "date-fns"
import {
  BookOpen,
  Download,
  File,
  FileArchive,
  FileBadge,
  FileImage,
  FileSpreadsheet,
  FileText,
  FolderSync,
  Loader2,
  Presentation,
  Trash2,
  Upload,
} from "lucide-react"
import type { LucideIcon } from "lucide-react"
import { Tooltip } from "radix-ui"
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react"
import { toast } from "sonner"

import {
  getAssignmentFileDownloadUrl,
  getAssignmentFiles,
  getDropboxAuthUrl,
  getDropboxStatus,
  readAssignmentFile,
  removeAssignmentFile,
  uploadAssignmentFile,
} from "@/api/assignment-files"
import { ConfirmDialog } from "@/components/ConfirmDialog"
import { StatePanel } from "@/components/StatePanel"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Separator } from "@/components/ui/separator"
import { Skeleton } from "@/components/ui/skeleton"
import {
  assignmentFileCategories,
  getAssignmentFileCategoryLabel,
} from "@/lib/assignment-files"
import { semanticTextClassNames, type SemanticTone } from "@/lib/assignment-presentation"
import { getFilePresentation, type FilePresentationKind } from "@/lib/file-presentation"
import { cn } from "@/lib/utils"
import type { AssignmentFile, AssignmentFileCategory, AuthUser } from "@/types"
import { getReaderFormat } from "../../shared/file-reader"

const FileReader = lazy(() => import("@/components/FileReader"))
const compactFileAction = "h-11 min-w-11 px-2 sm:h-9 sm:min-w-0 sm:px-3"

type AssignmentFilesProps = {
  assignmentId: number
  user: AuthUser
  actorName: string
  onActivityChange: () => void | Promise<void>
  canUpload?: boolean
  allowedCategories?: AssignmentFileCategory[]
  canDownload?: boolean
  canDelete?: boolean
  canManageFiles?: boolean
  assignmentLocked?: boolean
}

type DropboxStatus = {
  isConfigured: boolean
  isConnected: boolean
  missingKeys?: string[]
}

type FileVisual = {
  icon: LucideIcon
  label: string
  iconClassName: string
  tone: SemanticTone
}

const ownerUserId = import.meta.env.VITE_DROPBOX_OWNER_USER_ID as string | undefined

const fileIcons: Record<FilePresentationKind, LucideIcon> = {
  pdf: FileBadge,
  word: FileText,
  presentation: Presentation,
  spreadsheet: FileSpreadsheet,
  image: FileImage,
  archive: FileArchive,
  text: FileText,
  unknown: File,
}

function formatBytes(sizeBytes: number) {
  if (sizeBytes <= 0) {
    return "0 B"
  }

  const units = ["B", "KB", "MB", "GB"]
  const unitIndex = Math.min(Math.floor(Math.log(sizeBytes) / Math.log(1024)), units.length - 1)
  const value = sizeBytes / 1024 ** unitIndex
  return `${value.toFixed(value >= 10 || unitIndex === 0 ? 0 : 1)} ${units[unitIndex]}`
}

function getFileVisual(file: AssignmentFile): FileVisual {
  const presentation = getFilePresentation(file)
  return {
    icon: fileIcons[presentation.kind],
    label: presentation.label,
    iconClassName: semanticTextClassNames[presentation.tone],
    tone: presentation.tone,
  }
}

function groupFilesByCategory(files: AssignmentFile[]) {
  return assignmentFileCategories.map((category) => ({
    ...category,
    files: files.filter((file) => file.category === category.value),
  }))
}

export function AssignmentFiles({
  assignmentId,
  user,
  actorName,
  onActivityChange,
  canUpload = true,
  allowedCategories,
  canDownload = true,
  canDelete = true,
  canManageFiles = false,
  assignmentLocked = false,
}: AssignmentFilesProps) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [readingFile, setReadingFile] = useState<AssignmentFile | null>(null)
  const readingFileId = readingFile?.id
  const loadReadingFile = useCallback((signal: AbortSignal) => {
    if (readingFileId === undefined) return Promise.reject(new Error("Select a file to read."))
    return readAssignmentFile(user.id, readingFileId, signal)
  }, [readingFileId, user.id])
  const [status, setStatus] = useState<DropboxStatus | null>(null)
  const [statusError, setStatusError] = useState<string | null>(null)
  const [files, setFiles] = useState<AssignmentFile[]>([])
  const [category, setCategory] = useState<AssignmentFileCategory>("brief")
  const [isLoading, setIsLoading] = useState(true)
  const [isConnecting, setIsConnecting] = useState(false)
  const [isUploading, setIsUploading] = useState(false)
  const [uploadLabel, setUploadLabel] = useState<string | null>(null)
  const isOwner = ownerUserId ? user.id === ownerUserId : false
  const categoryOptions = useMemo(
    () =>
      allowedCategories?.length
        ? assignmentFileCategories.filter((item) => allowedCategories.includes(item.value))
        : assignmentFileCategories,
    [allowedCategories],
  )

  useEffect(() => {
    if (!categoryOptions.some((item) => item.value === category)) {
      setCategory(categoryOptions[0]?.value ?? "final")
    }
  }, [category, categoryOptions])

  const loadFiles = useCallback(async () => {
    if (!ownerUserId) {
      setStatus({
        isConfigured: false,
        isConnected: false,
        missingKeys: ["VITE_DROPBOX_OWNER_USER_ID"],
      })
      setStatusError(null)
      setFiles([])
      setIsLoading(false)
      return
    }

    setIsLoading(true)
    setStatus(null)
    setStatusError(null)
    try {
      const dropboxStatus = await getDropboxStatus(user.id)
      setStatus(dropboxStatus)
      if (dropboxStatus.isConnected) {
        setFiles(await getAssignmentFiles(user.id, assignmentId))
      } else {
        setFiles([])
      }
    } catch (error) {
      setFiles([])
      const message = error instanceof Error ? error.message : "Could not load assignment files."
      setStatusError(message)
      toast.error(message)
    } finally {
      setIsLoading(false)
    }
  }, [assignmentId, user.id])

  useEffect(() => {
    void loadFiles()
  }, [loadFiles])

  const groupedFiles = useMemo(() => groupFilesByCategory(files), [files])
  const hasFiles = files.length > 0
  const checkingConnection = isConnecting || (isLoading && !status)
  const connectionLabel = checkingConnection ? "Checking Dropbox connection" : status?.isConnected ? "Dropbox connected" : statusError ? "Could not check Dropbox connection" : "Dropbox disconnected"
  const connectionColor = checkingConnection ? "text-warning-foreground" : status?.isConnected ? "text-success-foreground" : "text-danger-foreground"

  const connectDropbox = async () => {
    if (!isOwner) {
      return
    }

    setIsConnecting(true)
    try {
      const { url } = await getDropboxAuthUrl(
        user.id,
        `/assignments/${assignmentId}`,
      )
      window.location.assign(url)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not start Dropbox setup.")
      setIsConnecting(false)
    }
  }

  const handleUpload = async (selectedFiles: FileList | null) => {
    const queue = Array.from(selectedFiles ?? [])
    if (queue.length === 0 || !status?.isConnected || !canUpload) {
      return
    }

    setIsUploading(true)
    try {
      for (const [index, file] of queue.entries()) {
        setUploadLabel(`Uploading ${index + 1} of ${queue.length}: ${file.name}`)
        await uploadAssignmentFile(user.id, {
          assignmentId,
          actorName,
          file,
          category,
        })
      }
      toast.success(queue.length === 1 ? "File uploaded" : "Files uploaded")
      await loadFiles()
      await onActivityChange()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Upload failed.")
    } finally {
      setIsUploading(false)
      setUploadLabel(null)
      if (inputRef.current) {
        inputRef.current.value = ""
      }
    }
  }

  const deleteFile = async (file: AssignmentFile) => {
    try {
      await removeAssignmentFile(user.id, actorName, file.id)
      toast.success("File removed")
      await loadFiles()
      await onActivityChange()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not remove file.")
    }
  }

  const downloadFile = async (file: AssignmentFile) => {
    try {
      const { url } = await getAssignmentFileDownloadUrl(user.id, file.id)
      window.open(url, "_blank", "noopener,noreferrer")
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not create download link.")
    }
  }

  return (
    <Card className="min-w-0">
      <CardHeader className="flex-row items-start justify-between gap-3 space-y-0 p-4 sm:p-6">
        <div className="min-w-0">
          <CardTitle>Files</CardTitle>
          <p className="mt-1 text-sm text-muted-foreground">
            {allowedCategories?.length === 1 && allowedCategories[0] === "final"
              ? "Upload completed work to the linked Dropbox account."
              : "Store assignment materials in your Dropbox."}
          </p>
        </div>
        <Tooltip.Provider>
          <Tooltip.Root>
            <Tooltip.Trigger asChild>
              <span role="img" aria-label={connectionLabel} tabIndex={0} className={cn("inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", connectionColor)}>
                <svg aria-hidden="true" viewBox="0 0 24 24" fill="currentColor" className="h-5 w-5">
                  <path d="M6 1.8 0 5.6l6 3.8L12 5.6 6 1.8Zm12 0-6 3.8 6 3.8 6-3.8-6-3.8ZM6 9.4 0 13.2 6 17l6-3.8L6 9.4Zm12 0-6 3.8 6 3.8 6-3.8-6-3.8Zm-6 5.1-6 3.8 6 3.9 6-3.9-6-3.8Z" />
                </svg>
              </span>
            </Tooltip.Trigger>
            <Tooltip.Portal>
              <Tooltip.Content sideOffset={4} className="z-50 rounded-md border bg-popover px-2 py-1 text-xs text-popover-foreground shadow-md">
                {connectionLabel}
              </Tooltip.Content>
            </Tooltip.Portal>
          </Tooltip.Root>
        </Tooltip.Provider>
      </CardHeader>
      <CardContent className="grid min-w-0 gap-5 p-4 pt-0 sm:p-6 sm:pt-0">
        {isLoading ? (
          <div className="grid gap-3">
            <Skeleton className="h-11" />
            <Skeleton className="h-24" />
          </div>
        ) : !ownerUserId ? (
          <div className="rounded-md border bg-muted/30 p-4 text-sm text-muted-foreground">
            Set <span className="font-medium text-foreground">VITE_DROPBOX_OWNER_USER_ID</span>{" "}
            and matching server Dropbox credentials to enable uploads.
          </div>
        ) : statusError ? (
          <StatePanel context="inline" tone="error" title={status?.isConnected ? "Could not load assignment files" : "Could not check Dropbox connection"} description="Files are temporarily unavailable." primaryAction={{ label: "Try again", onClick: () => void loadFiles() }} live="polite" />
        ) : !status?.isConfigured ? (
          <div className="grid gap-2 rounded-md border bg-muted/30 p-4 text-sm text-muted-foreground">
            <p>Dropbox credentials are not configured on the server.</p>
            {status?.missingKeys?.length ? (
              <p>
                Missing:{" "}
                <span className="font-mono text-foreground">
                  {status.missingKeys.join(", ")}
                </span>
              </p>
            ) : null}
          </div>
        ) : !status.isConnected && isOwner ? (
          <div className="flex flex-col gap-3 rounded-md border bg-muted/30 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="font-medium">Connect your Dropbox</p>
              <p className="mt-1 text-sm text-muted-foreground">
                Files uploaded here will be organized inside an Absolute Revision folder.
              </p>
            </div>
            <Button onClick={connectDropbox} disabled={isConnecting}>
              {isConnecting ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <FolderSync className="h-4 w-4" />
              )}
              Connect Dropbox
            </Button>
          </div>
        ) : !status.isConnected ? (
          <div className="grid gap-2 rounded-md border bg-muted/30 p-4 text-sm text-muted-foreground">
            <p className="font-medium text-foreground">Dropbox is not connected yet.</p>
            <p>
              Ask the configured owner to connect Dropbox before team members upload
              assignment files.
            </p>
          </div>
        ) : (
          <>
            {canUpload ? (
              <div className="flex items-end gap-3 rounded-md border p-3">
                <div className="grid min-w-0 flex-1 gap-2">
                  <span className="text-xs font-semibold uppercase tracking-normal text-muted-foreground">
                    File Category
                  </span>
                  {categoryOptions.length > 1 ? (
                    <Select
                      value={category}
                      onValueChange={(value) => setCategory(value as AssignmentFileCategory)}
                    >
                      <SelectTrigger aria-label="Choose file category" className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {categoryOptions.map((item) => (
                          <SelectItem key={item.value} value={item.value}>
                            {item.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  ) : (
                    <div className="flex min-h-10 items-center rounded-md border bg-muted/30 px-3 text-sm">
                      {getAssignmentFileCategoryLabel(categoryOptions[0]?.value ?? "final")}
                    </div>
                  )}
                </div>
                <input
                  ref={inputRef}
                  type="file"
                  multiple
                  className="sr-only"
                  onChange={(event) => void handleUpload(event.currentTarget.files)}
                />
                <Button
                  type="button"
                  onClick={() => inputRef.current?.click()}
                  disabled={isUploading}
                  aria-label="Upload"
                  title="Upload"
                  className="h-11 min-w-11 shrink-0 px-2 sm:h-10 sm:min-w-0 sm:px-4"
                >
                  {isUploading ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Upload className="h-4 w-4" />
                  )}
                  <span className="hidden sm:inline">Upload</span>
                </Button>
              </div>
            ) : null}

            {uploadLabel ? (
              <p className="truncate text-sm text-muted-foreground" title={uploadLabel}>{uploadLabel}</p>
            ) : null}

            {!hasFiles ? (
              <div className="rounded-md border border-dashed p-6 text-center text-sm text-muted-foreground">
                No files have been uploaded for this assignment yet.
              </div>
            ) : (
              <div className="grid min-w-0 gap-5">
                {groupedFiles.map((group) =>
                  group.files.length > 0 ? (
                    <div key={group.value} className="grid min-w-0 gap-3">
                      <div className="flex items-center justify-between gap-3">
                        <h3 className="text-base font-medium">
                          {getAssignmentFileCategoryLabel(group.value)}
                        </h3>
                        <Badge variant="outline">{group.files.length}</Badge>
                      </div>
                      <div className="grid min-w-0 gap-2">
                        {group.files.map((file) => {
                          const fileVisual = getFileVisual(file)
                          const FileIcon = fileVisual.icon
                          return (
                            <div
                              key={file.id}
                              role="group"
                              aria-label={file.name}
                              className="flex min-w-0 flex-col gap-3 rounded-md border p-3 sm:flex-row sm:items-center sm:justify-between"
                            >
                              <div className="flex min-w-0 items-start gap-3">
                                <div className="mt-0.5 shrink-0 rounded-md border bg-muted p-2">
                                  <FileIcon className={cn("h-4 w-4", fileVisual.iconClassName)} />
                                </div>
                                <div className="min-w-0">
                                  <p className="truncate font-medium leading-6" title={file.name}>{file.name}</p>
                                  <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                                    <Badge
                                      variant={fileVisual.tone}
                                      className="h-5 rounded px-1.5 py-0 text-[10px] font-semibold tracking-normal"
                                    >
                                      {fileVisual.label}
                                    </Badge>
                                    <span>
                                      {formatBytes(file.sizeBytes)} - Uploaded{" "}
                                      {format(parseISO(file.createdAt), "MMM d, yyyy h:mm a")}
                                    </span>
                                  </div>
                                </div>
                              </div>
                              {canDownload || canDelete ? (
                                <div className="flex shrink-0 flex-wrap justify-end gap-2">
                                  {canDownload && file.status === "ready" && getReaderFormat(file.name) ? (
                                    <Button variant="outline" size="sm" aria-label="View" title="View" className={compactFileAction} onClick={() => setReadingFile(file)}>
                                      <BookOpen className="h-4 w-4" />
                                      <span className="hidden sm:inline">View</span>
                                    </Button>
                                  ) : null}
                                  {canDownload ? (
                                    <Button
                                      variant="outline"
                                      size="sm"
                                      aria-label="Download"
                                      title="Download"
                                      className={compactFileAction}
                                      onClick={() => void downloadFile(file)}
                                    >
                                      <Download className="h-4 w-4" />
                                      <span className="hidden sm:inline">Download</span>
                                    </Button>
                                  ) : null}
                                  {canDelete && (canManageFiles || (!assignmentLocked && file.userId === user.id && ["draft", "final", "other"].includes(file.category))) ? (
                                    <ConfirmDialog
                                      title="Remove file?"
                                      description="This removes the file from Dropbox and the assignment."
                                      confirmLabel="Remove"
                                      onConfirm={() => deleteFile(file)}
                                    >
                                      <Button variant="outline" size="sm" aria-label="Remove" title="Remove" className={compactFileAction}>
                                        <Trash2 className="h-4 w-4" />
                                        <span className="hidden sm:inline">Remove</span>
                                      </Button>
                                    </ConfirmDialog>
                                  ) : null}
                                </div>
                              ) : null}
                            </div>
                          )
                        })}
                      </div>
                      <Separator />
                    </div>
                  ) : null,
                )}
              </div>
            )}
          </>
        )}
      </CardContent>
      {readingFile ? <Suspense fallback={<p role="status" className="px-6 pb-4 text-sm text-muted-foreground">Opening reader...</p>}><FileReader key={readingFile.id} file={readingFile} loadFile={loadReadingFile} onClose={() => setReadingFile(null)} /></Suspense> : null}
    </Card>
  )
}
