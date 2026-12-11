import { lazy, Suspense, useCallback, useEffect, useRef, useState, type FormEvent } from "react"
import { Link, useNavigate } from "react-router-dom"
import { ArrowLeft, BookOpen, Download, ExternalLink, FileImage, FileText, Inbox, Loader2, RefreshCw, Search } from "lucide-react"
import { toast } from "sonner"

import { ClientSubmissionsError, convertClientSubmission, getClientSubmissionDownloadUrl, getClientSubmissions, readClientSubmissionFile } from "@/api/client-submissions"
import { Navbar } from "@/components/Navbar"
import { StatePanel } from "@/components/StatePanel"
import { SubmissionConversionDialog } from "@/components/SubmissionConversionDialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { StatusDot } from "@/components/ui/status-dot"
import { useWorkspace } from "@/hooks/useWorkspace"
import { workspaceKeys, isWorkspaceCurrent } from "@/lib/workspace-cache"
import type { AuthUser } from "@/types"
import type { ClientSubmission, ClientSubmissionFile, ClientSubmissionsPage, SubmissionAssignmentInput } from "../../shared/client-submissions"
import { getReaderFormat, maxReaderBytes } from "../../shared/file-reader"

const FileReader = lazy(() => import("@/components/FileReader"))
const fileActionClassName = "size-11 p-0 sm:h-9 sm:w-auto sm:px-3"

function formatBytes(bytes: number) {
  return bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB` : bytes >= 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${bytes} B`
}

export function ClientSubmissions({ user, onSignOut }: { user: AuthUser; onSignOut: () => void | Promise<void> }) {
  const navigate = useNavigate()
  const { client, identity } = useWorkspace()
  const [page, setPage] = useState<ClientSubmissionsPage | null>(null)
  const [searchInput, setSearchInput] = useState("")
  const [search, setSearch] = useState("")
  const [status, setStatus] = useState("new")
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState<Error | null>(null)
  const [selected, setSelected] = useState<ClientSubmission | null>(null)
  const [reading, setReading] = useState<{ submissionId: string; file: ClientSubmissionFile } | null>(null)
  const [downloadKey, setDownloadKey] = useState<string | null>(null)
  const [downloadReady, setDownloadReady] = useState<{ key: string; url: string } | null>(null)
  const requestId = useRef(0)

  const loadPreview = useCallback((signal: AbortSignal) => {
    if (!reading) return Promise.reject(new Error("Select a file to preview."))
    return readClientSubmissionFile(reading.submissionId, reading.file.index, signal)
  }, [reading])

  const load = useCallback(async (cursor?: string | null) => {
    const token = ++requestId.current
    setIsLoading(true)
    setError(null)
    try {
      const result = await getClientSubmissions({ search, status, cursor })
      if (token !== requestId.current) return
      setPage((previous) => cursor && previous ? { ...result, submissions: [...previous.submissions, ...result.submissions] } : result)
    } catch (caught) {
      if (token === requestId.current) setError(caught instanceof Error ? caught : new Error("Could not load submissions."))
    } finally { if (token === requestId.current) setIsLoading(false) }
  }, [search, status])

  useEffect(() => { setPage(null); void load(); return () => { requestId.current += 1 } }, [load, user.id])

  const searchSubmissions = (event: FormEvent) => {
    event.preventDefault()
    if (search === searchInput.trim()) void load()
    else setSearch(searchInput.trim())
  }

  const download = async (submissionId: string, fileIndex: number) => {
    setDownloadKey(`${submissionId}-${fileIndex}`)
    const tab = window.open("about:blank", "_blank")
    if (tab) tab.opener = null
    try {
      const { url } = await getClientSubmissionDownloadUrl(submissionId, fileIndex)
      if (tab) tab.location.replace(url)
      else setDownloadReady({ key: `${submissionId}-${fileIndex}`, url })
    } catch (caught) {
      tab?.close()
      toast.error(caught instanceof Error ? caught.message : "Could not download this file.")
    }
    finally { setDownloadKey(null) }
  }

  const convert = async (input: SubmissionAssignmentInput) => {
    const { assignmentId } = await convertClientSubmission(input)
    if (!isWorkspaceCurrent(identity)) return
    void client.invalidateQueries({ queryKey: workspaceKeys.assignments(user.id, input.teamId) })
    setSelected(null)
    toast.success("Assignment created with the client's uploaded files.")
    navigate(`/assignments/${assignmentId}`)
  }

  const accessDenied = error instanceof ClientSubmissionsError && [401, 403].includes(error.status)
  return (
    <div className="min-h-screen bg-background">
      <Navbar user={user} onSignOut={onSignOut} activeTeamName={null} canViewSubmissions={!accessDenied} />
      <main className="mx-auto grid max-w-6xl grid-cols-1 gap-5 px-4 py-6 sm:gap-6">
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3">
          <Button asChild variant="ghost" size="sm" className="col-start-1 row-start-1 w-fit"><Link to="/dashboard"><ArrowLeft className="h-4 w-4" />Dashboard</Link></Button>
          <div className="col-span-2 row-start-2 sm:col-span-1">
            <h1 className="text-3xl font-semibold">Client submissions</h1>
            <p className="mt-2 text-sm text-muted-foreground">Review incoming documents and images, then assign the work to your team.</p>
          </div>
          {!accessDenied ? (
            <Button variant="outline" className="col-start-2 row-start-1 size-11 p-0 sm:row-start-2 sm:h-10 sm:w-auto sm:px-4" onClick={() => void load()} disabled={isLoading} aria-label="Refresh" title="Refresh">
              <RefreshCw className="h-4 w-4" /><span className="hidden sm:inline">Refresh</span>
            </Button>
          ) : null}
        </div>

        {!accessDenied ? (
          <form onSubmit={searchSubmissions} className="grid grid-cols-[minmax(0,1fr)_auto] gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,15rem)_auto]">
            <Input value={searchInput} onChange={(event) => setSearchInput(event.target.value)} maxLength={200} placeholder="Search client name, email, or file" aria-label="Search client submissions" className="col-span-2 min-w-0 sm:col-span-1" />
            <select aria-label="Submission status" className="h-11 min-w-0 rounded-md border bg-background px-3 text-sm sm:h-10" value={status} onChange={(event) => setStatus(event.target.value)}>
              <option value="new">New submissions</option><option value="converted">Converted to assignments</option><option value="all">All submissions</option>
            </select>
            <Button type="submit" aria-label="Search" title="Search" className="size-11 p-0 sm:h-10 sm:w-auto sm:px-4"><Search className="h-4 w-4" /><span className="hidden sm:inline">Search</span></Button>
          </form>
        ) : null}

        {error ? (
          <StatePanel context="page" tone="error" title={accessDenied ? "Admin access required" : "Could not load submissions"} description={error.message} live="assertive" primaryAction={accessDenied ? { label: "Back to dashboard", onClick: () => navigate("/dashboard") } : { label: "Try again", onClick: () => void load() }} />
        ) : isLoading && !page ? (
          <div aria-busy="true" aria-label="Loading client submissions" className="grid gap-4"><Skeleton className="h-40" /><Skeleton className="h-40" /></div>
        ) : page?.submissions.length === 0 ? (
          <StatePanel icon={Inbox} title={search || status === "converted" ? "No matching submissions" : "No client submissions yet"} description={search ? "Try a different client name, email, or filename." : "New client uploads will appear here. Files uploaded before this inbox was introduced remain in Dropbox."} />
        ) : (
          <div className="grid grid-cols-1 gap-4" aria-busy={isLoading}>
            {page?.submissions.map((submission) => {
              const readyFiles = submission.files.filter((file) => file.status === "ready")
              const hasPending = submission.files.some((file) => file.status === "pending")
              return (
                <Card key={submission.id} className="min-w-0">
                  <CardHeader className="items-start gap-2 p-4 sm:flex-row sm:justify-between sm:p-6">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <h2 className="min-w-0 break-words text-lg font-semibold">{submission.fullName}</h2>
                        {!submission.convertedAt && !hasPending ? <><StatusDot /><span className="sr-only">New submission</span></> : null}
                      </div>
                      <a href={`mailto:${submission.email}`} className="mt-1 block break-all text-sm text-muted-foreground underline underline-offset-4">{submission.email}</a>
                      <p className="mt-2 text-xs text-muted-foreground">Received {new Date(submission.submittedAt).toLocaleString()} · {readyFiles.length} of {submission.files.length} files uploaded</p>
                    </div>
                    {submission.convertedAt ? <Badge variant="secondary">Assignment created</Badge> : hasPending ? <Badge variant="outline">Uploading</Badge> : null}
                  </CardHeader>
                  <CardContent className="grid grid-cols-1 gap-4 px-4 pb-4 sm:px-6 sm:pb-6">
                    <ul className="grid grid-cols-1 gap-2" aria-label={`Files from ${submission.fullName}`}>
                      {submission.files.map((file) => {
                        const Icon = file.mimeType.startsWith("image/") ? FileImage : FileText
                        const key = `${submission.id}-${file.index}`
                        const canPreview = getReaderFormat(file.name) && file.sizeBytes <= maxReaderBytes
                        return (
                          <li key={file.index} className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-2 rounded-md border p-2 sm:gap-3 sm:p-3">
                            <div className="flex min-w-0 items-start gap-2 sm:gap-3">
                              <Icon className="mt-1 h-4 w-4 shrink-0 text-muted-foreground" />
                              <div className="min-w-0">
                                <p className="truncate text-sm font-medium" title={file.name}>{file.name}</p>
                                <p className="mt-1 text-xs text-muted-foreground">{formatBytes(file.sizeBytes)}{file.status !== "ready" ? ` · ${file.status === "failed" ? "Upload failed" : "Waiting for upload"}` : ""}</p>
                              </div>
                            </div>
                            {file.status === "ready" ? (
                              <div className="flex gap-1 sm:gap-2">
                                {canPreview ? (
                                  <Button variant="outline" size="sm" className={fileActionClassName} aria-label={`View ${file.name}`} title="View file" onClick={() => setReading({ submissionId: submission.id, file })}>
                                    <BookOpen className="h-4 w-4" /><span className="hidden sm:inline">View</span>
                                  </Button>
                                ) : null}
                                <Button variant="outline" size="sm" className={fileActionClassName} disabled={downloadKey !== null} aria-label={`Download ${file.name}`} title="Download file" onClick={() => void download(submission.id, file.index)}>
                                  {downloadKey === key ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}<span className="hidden sm:inline">Download</span>
                                </Button>
                              </div>
                            ) : null}
                            {downloadReady?.key === key && file.status === "ready" ? (
                              <Button asChild variant="outline" size="sm" className={`col-span-2 justify-self-end ${fileActionClassName}`}>
                                <a href={downloadReady.url} target="_blank" rel="noopener noreferrer" aria-label="Open file" title="Open file"><ExternalLink className="h-4 w-4" /><span className="hidden sm:inline">Open file</span></a>
                              </Button>
                            ) : null}
                          </li>
                        )
                      })}
                    </ul>
                    {submission.convertedAt ? (
                      submission.assignmentId ? <Button asChild className="w-fit"><Link to={`/assignments/${submission.assignmentId}`}>Open assignment</Link></Button> : <p className="text-sm text-muted-foreground">The assignment was removed.</p>
                    ) : (
                      <div className="flex flex-col gap-2 sm:items-end">
                        {hasPending ? <p className="text-sm text-muted-foreground">Refresh after the client finishes uploading.</p> : submission.files.some((file) => file.status === "failed") ? <p className="text-sm text-muted-foreground">Only successfully uploaded files will be attached.</p> : null}
                        {page.teams.length === 0 ? <p className="text-sm text-muted-foreground">Create a team you manage before converting submissions.</p> : null}
                        <Button className="h-11 w-full sm:h-10 sm:w-auto" disabled={readyFiles.length === 0 || hasPending || page.teams.length === 0 || isLoading} onClick={() => setSelected(submission)}>Create assignment</Button>
                      </div>
                    )}
                  </CardContent>
                </Card>
              )
            })}
            {page?.nextCursor ? <Button variant="outline" disabled={isLoading} onClick={() => void load(page.nextCursor)}>{isLoading ? "Loading" : "Load more submissions"}</Button> : null}
          </div>
        )}
      </main>
      {selected && page ? <SubmissionConversionDialog key={selected.id} submission={selected} teams={page.teams} userId={user.id} onClose={() => setSelected(null)} onConvert={convert} /> : null}
      {reading ? (
        <Suspense fallback={<p role="status" className="px-4 pb-4 text-sm text-muted-foreground">Opening reader...</p>}>
          <FileReader key={`${reading.submissionId}-${reading.file.index}`} file={reading.file} loadFile={loadPreview} onClose={() => setReading(null)} />
        </Suspense>
      ) : null}
    </div>
  )
}
