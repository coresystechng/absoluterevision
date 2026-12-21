import { FileUp, X } from "lucide-react"
import { useEffect, useState } from "react"
import { toast } from "sonner"

import { Badge } from "@/components/ui/badge"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { buttonVariants } from "@/components/ui/button-variants"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import {
  assignmentStatuses,
  getAssignmentProgress,
  getAssignmentProgressStages,
} from "@/lib/assignment-status"
import {
  assignmentFileCategories,
  getAssignmentFileCategoryLabel,
} from "@/lib/assignment-files"
import {
  assignmentTypes,
  defaultAssignmentType,
  normalizeAssignmentType,
} from "@/lib/assignment-types"
import {
  getInitialWorkflowStage,
  isWorkflowStageForType,
} from "@/lib/assignment-workflows"
import type {
  Assignment,
  AssignmentFileCategory,
  AssignmentFileUpload,
  AssignmentInput,
  AssignmentProgressStage,
  AssignmentPriority,
  AssignmentStatus,
  AssignmentType,
  TeamMember,
} from "@/types"

const priorityOptions: Array<{ value: AssignmentPriority; label: string }> = [
  { value: "high", label: "High" },
  { value: "medium", label: "Medium" },
  { value: "low", label: "Low" },
]

const emptyTeamMembers: TeamMember[] = []

type AssignmentForm = Required<Omit<AssignmentInput, "teamId" | "assigneeUserId">> & {
  teamId?: number
  assigneeUserId?: string
}

function getInitialForm(
  assignment?: Assignment,
  teamId?: number | null,
  teamMembers: TeamMember[] = emptyTeamMembers,
): AssignmentForm {
  const status = assignment?.status ?? "not-started"
  const category = normalizeAssignmentType(assignment?.category)
  const progressStage = assignment?.progressStage ?? getInitialWorkflowStage(category)

  return {
    teamId: assignment?.teamId ?? teamId ?? undefined,
    assigneeUserId: assignment?.assigneeUserId ?? teamMembers[0]?.userId,
    title: assignment?.title ?? "",
    category,
    priority: assignment?.priority ?? "medium",
    status,
    progressStage,
    dueDate: assignment?.dueDate ?? "",
    dueTime: assignment?.dueTime ?? "",
    progress: getAssignmentProgress(status, progressStage, category, assignment?.progress ?? 0),
    notes: assignment?.notes ?? "",
  }
}

type AssignmentDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  assignment?: Assignment
  teamId?: number | null
  teamMembers?: TeamMember[]
  canAssign?: boolean
  onSave: (
    input: AssignmentInput,
    files: AssignmentFileUpload[],
  ) => Promise<{ fileUploadFailed?: boolean } | void>
}

export function AssignmentDialog({
  open,
  onOpenChange,
  assignment,
  teamId,
  teamMembers = emptyTeamMembers,
  canAssign = false,
  onSave,
}: AssignmentDialogProps) {
  const [form, setForm] = useState(getInitialForm(assignment, teamId, teamMembers))
  const [fileCategory, setFileCategory] = useState<AssignmentFileCategory>("brief")
  const [selectedFiles, setSelectedFiles] = useState<AssignmentFileUpload[]>([])
  const [isSaving, setIsSaving] = useState(false)
  const [pendingAssignmentType, setPendingAssignmentType] = useState<AssignmentType | null>(null)
  const [pendingProgressStage, setPendingProgressStage] = useState<string>("")

  const assignmentType = normalizeAssignmentType(form.category)
  const progressStages = getAssignmentProgressStages(assignmentType)

  useEffect(() => {
    if (open) {
      setForm(getInitialForm(assignment, teamId, teamMembers))
      setFileCategory("brief")
      setSelectedFiles([])
      setPendingAssignmentType(null)
      setPendingProgressStage("")
    }
  }, [assignment, open, teamId, teamMembers])

  const updateStatus = (status: AssignmentStatus) => {
    setForm((current) => {
      const currentType = normalizeAssignmentType(current.category)
      const progressStage = status === "not-started"
        ? getInitialWorkflowStage(currentType)
        : current.progressStage ?? getInitialWorkflowStage(currentType)

      return {
        ...current,
        status,
        progressStage,
        progress: getAssignmentProgress(status, progressStage, currentType, current.progress),
      }
    })
  }

  const updateProgressStage = (progressStage: AssignmentProgressStage) => {
    setForm((current) => {
      const currentType = normalizeAssignmentType(current.category)
      if (!progressStage || !isWorkflowStageForType(currentType, progressStage)) return current
      return {
        ...current,
        status: "ongoing",
        progressStage,
        progress: getAssignmentProgress("ongoing", progressStage, currentType),
      }
    })
  }

  const applyAssignmentType = (nextType: AssignmentType, nextStage?: string) => {
    setForm((current) => {
      const progressStage = current.status === "not-started"
        ? getInitialWorkflowStage(nextType)
        : nextStage && isWorkflowStageForType(nextType, nextStage)
          ? nextStage
          : getInitialWorkflowStage(nextType)

      return {
        ...current,
        category: nextType,
        progressStage,
        progress: getAssignmentProgress(current.status, progressStage, nextType),
      }
    })
    setPendingAssignmentType(null)
    setPendingProgressStage("")
  }

  const requestAssignmentTypeChange = (nextType: AssignmentType) => {
    if (nextType === assignmentType) return
    if (assignment && form.status !== "not-started") {
      setPendingAssignmentType(nextType)
      setPendingProgressStage(getInitialWorkflowStage(nextType))
      return
    }
    applyAssignmentType(nextType)
  }

  const addSelectedFiles = (fileList: FileList | null) => {
    const files = Array.from(fileList ?? [])
    if (files.length === 0) {
      return
    }

    setSelectedFiles((current) => [
      ...current,
      ...files.map((file) => ({
        file,
        category: fileCategory,
      })),
    ])
  }

  const removeSelectedFile = (index: number) => {
    setSelectedFiles((current) => current.filter((_, currentIndex) => currentIndex !== index))
  }

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!form.title.trim()) {
      toast.error("Title is required")
      return
    }
    if (form.status !== "not-started" && !isWorkflowStageForType(assignmentType, form.progressStage)) {
      toast.error("Choose a progress stage for this assignment type.")
      return
    }

    setIsSaving(true)
    try {
      const result = await onSave(
        {
          ...form,
          teamId: form.teamId,
          assigneeUserId: form.assigneeUserId,
        },
        selectedFiles,
      )
      onOpenChange(false)
      if (result?.fileUploadFailed) {
        toast.warning("Assignment saved, but some files could not be uploaded.")
      } else {
        toast.success(assignment ? "Assignment updated" : "Assignment created")
      }
    } catch {
      toast.error("Something went wrong. Try again.")
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent
          className="max-w-2xl"
          onPointerDownOutside={(event) => event.preventDefault()}
        >
        <DialogHeader>
          <DialogTitle>{assignment ? "Edit assignment" : "New assignment"}</DialogTitle>
          <DialogDescription>
            Capture the work, deadline, priority, and current progress.
          </DialogDescription>
        </DialogHeader>

        <form className="grid gap-4" onSubmit={submit}>
          <div className="grid gap-2">
            <Label htmlFor="title">Title</Label>
            <Input
              id="title"
              value={form.title}
              onChange={(event) => setForm((current) => ({ ...current, title: event.target.value }))}
              required
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <div className="grid gap-2">
              <Label htmlFor="assignment-type">Type</Label>
              <Select
                value={form.category ?? defaultAssignmentType}
                onValueChange={(value) => requestAssignmentTypeChange(value as AssignmentType)}
              >
                <SelectTrigger id="assignment-type">
                  <SelectValue placeholder="Select type" />
                </SelectTrigger>
                <SelectContent>
                  {assignmentTypes.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="dueDate">Due date</Label>
              <Input
                id="dueDate"
                type="date"
                value={form.dueDate ?? ""}
                onChange={(event) => setForm((current) => ({ ...current, dueDate: event.target.value }))}
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="dueTime">Due time</Label>
              <Input
                id="dueTime"
                type="time"
                value={form.dueTime ?? ""}
                onChange={(event) => setForm((current) => ({ ...current, dueTime: event.target.value }))}
                aria-describedby="assignment-due-time-help"
              />
              <p id="assignment-due-time-help" className="text-xs text-muted-foreground">
                Lagos time. Defaults to 11:59 p.m. when only a date is set.
              </p>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            {canAssign ? (
              <div className="grid gap-2 sm:col-span-3">
                <Label htmlFor="assignment-assignee">Assignee</Label>
                <Select
                  value={form.assigneeUserId ?? ""}
                  onValueChange={(value) =>
                    setForm((current) => ({ ...current, assigneeUserId: value }))
                  }
                >
                  <SelectTrigger id="assignment-assignee">
                    <SelectValue placeholder="Select a team member" />
                  </SelectTrigger>
                  <SelectContent>
                    {teamMembers.map((member) => (
                      <SelectItem key={member.userId} value={member.userId}>
                        {member.displayName || member.email}
                        {member.role === "admin" ? " (Admin)" : ""}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            ) : null}

            <div className="grid gap-2">
              <Label htmlFor="assignment-priority">Priority</Label>
              <Select
                value={form.priority}
                onValueChange={(value) => setForm((current) => ({ ...current, priority: value as AssignmentPriority }))}
              >
                <SelectTrigger id="assignment-priority">
                  <SelectValue placeholder="Select priority" />
                </SelectTrigger>
                <SelectContent>
                  {priorityOptions.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="assignment-status">Status</Label>
              <Select value={form.status} onValueChange={(value) => updateStatus(value as AssignmentStatus)}>
                <SelectTrigger id="assignment-status">
                  <SelectValue placeholder="Select status" />
                </SelectTrigger>
                <SelectContent>
                  {assignmentStatuses.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-2">
              <div className="flex items-center justify-between gap-3">
                <Label htmlFor="assignment-progress">Progress</Label>
                <span className="text-sm font-medium">{form.progress}%</span>
              </div>
              <Select
                value={form.status === "not-started" ? "not-started" : form.progressStage}
                onValueChange={(value) => {
                  if (value && value !== "not-started") updateProgressStage(value)
                }}
                disabled={form.status === "completed"}
              >
                <SelectTrigger id="assignment-progress">
                  <SelectValue placeholder="Select progress" />
                </SelectTrigger>
                <SelectContent>
                  {form.status === "not-started" ? <SelectItem value="not-started">Not started · 0%</SelectItem> : null}
                  {form.status !== "not-started" && form.progressStage && !isWorkflowStageForType(assignmentType, form.progressStage) ? (
                    <SelectItem value={form.progressStage}>Previous stage · {form.progress}%</SelectItem>
                  ) : null}
                  {progressStages.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label} · {option.progress}%{option.optional ? " · optional" : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="grid gap-2">
            <Label htmlFor="notes">Notes</Label>
            <Textarea
              id="notes"
              value={form.notes ?? ""}
              onChange={(event) => setForm((current) => ({ ...current, notes: event.target.value }))}
            />
          </div>

          <div className="grid gap-3 rounded-md border p-3">
            <div className="grid gap-1">
              <Label>Assignment files</Label>
              <p className="text-sm text-muted-foreground">
                Attach briefs, notes, slides, guides, and drafts to this assignment.
              </p>
            </div>
            <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
              <div className="grid gap-2">
                <Label htmlFor="file-category">File category</Label>
                <Select
                  value={fileCategory}
                  onValueChange={(value) => setFileCategory(value as AssignmentFileCategory)}
                >
                  <SelectTrigger id="file-category">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {assignmentFileCategories.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <Button type="button" variant="outline" asChild>
                <Label htmlFor="assignment-files" className="cursor-pointer">
                  <FileUp className="h-4 w-4" />
                  Choose files
                </Label>
              </Button>
              <input
                id="assignment-files"
                type="file"
                multiple
                className="sr-only"
                onChange={(event) => {
                  addSelectedFiles(event.currentTarget.files)
                  event.currentTarget.value = ""
                }}
              />
            </div>

            {selectedFiles.length > 0 ? (
              <div className="grid gap-2">
                {selectedFiles.map((item, index) => (
                  <div
                    key={`${item.file.name}-${item.file.size}-${index}`}
                    className="flex items-center justify-between gap-3 rounded-md border bg-muted/30 px-3 py-2"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">{item.file.name}</p>
                      <Badge variant="outline" className="mt-1">
                        {getAssignmentFileCategoryLabel(item.category)}
                      </Badge>
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      aria-label={`Remove ${item.file.name}`}
                      onClick={() => removeSelectedFile(index)}
                    >
                      <X className="h-4 w-4" />
                    </Button>
                  </div>
                ))}
              </div>
            ) : null}
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={isSaving}>
              {isSaving ? "Saving..." : "Save assignment"}
            </Button>
          </DialogFooter>
        </form>
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={pendingAssignmentType !== null}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setPendingAssignmentType(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Change assignment type?</AlertDialogTitle>
            <AlertDialogDescription>
              The progress workflow will change to {pendingAssignmentType ?? "the selected type"}.
              Choose the stage that matches the work already completed for the new type.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {pendingAssignmentType ? (
            <div className="grid gap-2">
              <Label htmlFor="assignment-type-stage">New progress stage</Label>
              <Select value={pendingProgressStage} onValueChange={setPendingProgressStage}>
                <SelectTrigger id="assignment-type-stage">
                  <SelectValue placeholder="Select a stage" />
                </SelectTrigger>
                <SelectContent>
                  {getAssignmentProgressStages(pendingAssignmentType).map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label} · {option.progress}%
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          ) : null}
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className={buttonVariants()}
              disabled={!pendingAssignmentType || !pendingProgressStage}
              onClick={() => pendingAssignmentType && applyAssignmentType(pendingAssignmentType, pendingProgressStage)}
            >
              Confirm stage
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
