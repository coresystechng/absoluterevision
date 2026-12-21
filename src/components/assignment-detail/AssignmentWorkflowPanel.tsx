import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Label } from "@/components/ui/label"
import { Progress } from "@/components/ui/progress"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { assignmentStatuses, getAssignmentProgressStages } from "@/lib/assignment-status"
import { getDeadlinePresentation, getPriorityPresentation, getProgressPresentation, semanticTextClassNames } from "@/lib/assignment-presentation"
import { normalizeAssignmentType } from "@/lib/assignment-types"
import type { Assignment, AssignmentProgressStage, AssignmentStatus } from "@/types"

type AssignmentWorkflowPanelProps = {
  assignment: Assignment
  canManage: boolean
  canUpdateProgress: boolean
  saving: boolean
  error: boolean
  onStatus: (value: AssignmentStatus) => void
  onProgress: (value: AssignmentProgressStage) => void
}

export function AssignmentWorkflowPanel({ assignment, canManage, canUpdateProgress, saving, error, onStatus, onProgress }: AssignmentWorkflowPanelProps) {
  const priority = getPriorityPresentation(assignment.priority)
  const deadline = getDeadlinePresentation(assignment)
  const assignmentType = normalizeAssignmentType(assignment.category)
  const progressStages = getAssignmentProgressStages(assignmentType)
  const progress = getProgressPresentation(assignment.status, assignment.progressStage, assignmentType, assignment.progress)
  const progressLocked = assignment.status === "completed"
  const selectValue = assignment.status === "not-started" ? "not-started" : assignment.progressStage

  return (
    <Card>
      <CardHeader><CardTitle>Details</CardTitle></CardHeader>
      <CardContent className="grid gap-5">
        <dl className="grid grid-cols-2 gap-4 text-sm">
          <div><dt className="text-muted-foreground">Type</dt><dd className="mt-1 font-medium">{assignmentType}</dd></div>
          <div><dt className="text-muted-foreground">Priority</dt><dd className="mt-1"><Badge variant={priority.tone}>{priority.label}</Badge></dd></div>
          <div><dt className="text-muted-foreground">Team</dt><dd className="mt-1 font-medium">{assignment.teamName}</dd></div>
          <div><dt className="text-muted-foreground">Assignee</dt><dd className="mt-1 font-medium">{assignment.assigneeName || assignment.assigneeEmail || "Unassigned"}</dd></div>
          <div className="col-span-2"><dt className="text-muted-foreground">Deadline</dt><dd className={`mt-1 font-medium ${semanticTextClassNames[deadline.tone]}`}>{deadline.label}</dd></div>
        </dl>
        {canManage || canUpdateProgress ? (
          <div className="grid gap-4">
            {canManage ? (
              <div className="grid gap-1">
                <Label htmlFor="assignment-view-status">Status</Label>
                <Select value={assignment.status} onValueChange={(value) => onStatus(value as AssignmentStatus)} disabled={saving}>
                  <SelectTrigger id="assignment-view-status"><SelectValue /></SelectTrigger>
                  <SelectContent>{assignmentStatuses.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}</SelectContent>
                </Select>
              </div>
            ) : (
              <p className="text-sm"><span className="text-muted-foreground">Status:</span> <span className="font-medium">{assignment.status === "not-started" ? "Not Started" : assignment.status === "completed" ? "Completed" : "Ongoing"}</span></p>
            )}
            <div className="grid gap-1">
              <Label htmlFor="assignment-view-progress">Progress</Label>
              <Select
                value={selectValue}
                onValueChange={(value) => {
                  if (value && value !== "not-started") onProgress(value)
                }}
                disabled={saving || progressLocked || !canUpdateProgress}
              >
                <SelectTrigger id="assignment-view-progress"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {assignment.status === "not-started" ? <SelectItem value="not-started">Not started · 0%</SelectItem> : null}
                  {progress.legacy && assignment.status !== "not-started" ? (
                    <SelectItem value={assignment.progressStage}>{progress.label} · {assignment.progress}%</SelectItem>
                  ) : null}
                  {progressStages.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.label} · {item.progress}%{item.optional ? " · optional" : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
        ) : (
          <p className="text-sm"><span className="text-muted-foreground">Current stage:</span> <span className="font-medium">{progress.label}</span></p>
        )}
        <div className="grid gap-2">
          <div className="flex justify-between gap-3 text-sm">
            <span>{progress.label}</span>
            <span>{assignment.progress}%</span>
          </div>
          <Progress
            value={assignment.progress}
            tone={progress.tone}
            aria-label="Assignment progress"
            aria-valuetext={`${progress.label}, ${assignment.progress}%`}
          />
          <p className="text-sm text-muted-foreground">
            {progress.position ? `Stage ${progress.position} of ${progress.total}` : assignment.status === "not-started" ? "No active stage" : "Previous workflow stage"}
            {progress.next ? ` · Next: ${progress.next.label} (${progress.next.progress}%)` : ""}
          </p>
          {progress.legacy && assignment.status === "ongoing" ? (
            <p className="text-sm text-muted-foreground">This assignment is still on a previous stage. Choose a current stage to continue.</p>
          ) : null}
        </div>
        {saving ? <p role="status" className="text-sm text-muted-foreground">Saving assignment progress…</p> : null}
        {error ? <p role="alert" className="text-sm text-danger-foreground">The progress change could not be saved. Your last confirmed values are shown.</p> : null}
      </CardContent>
    </Card>
  )
}
