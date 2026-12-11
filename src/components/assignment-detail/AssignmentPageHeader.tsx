import { ArrowLeft, MoreHorizontal, Pencil, Trash2 } from "lucide-react"
import { Link } from "react-router-dom"

import { ConfirmDialog } from "@/components/ConfirmDialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { getStatusPresentation } from "@/lib/assignment-presentation"
import type { Assignment } from "@/types"

type AssignmentPageHeaderProps = {
  assignment: Assignment
  canManage: boolean
  onEdit: () => void
  onDelete: () => Promise<void>
}

export function AssignmentPageHeader({ assignment, canManage, onEdit, onDelete }: AssignmentPageHeaderProps) {
  const status = getStatusPresentation(assignment.status)

  return (
    <div className="grid gap-4">
      <div className="flex items-center justify-between gap-4">
        <Link to="/dashboard" className="flex min-h-10 w-fit items-center gap-2 text-sm font-medium">
          <ArrowLeft className="h-4 w-4" />
          Dashboard
        </Link>
        {canManage ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button type="button" variant="ghost" size="icon" aria-label="Assignment actions">
                <MoreHorizontal className="h-5 w-5" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={onEdit}>
                <Pencil className="h-4 w-4" />
                Edit
              </DropdownMenuItem>
              <ConfirmDialog title="Delete assignment?" description="This removes the assignment permanently." onConfirm={onDelete}>
                <DropdownMenuItem className="text-destructive focus:text-destructive" onSelect={(event) => event.preventDefault()}>
                  <Trash2 className="h-4 w-4" />
                  Delete
                </DropdownMenuItem>
              </ConfirmDialog>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </div>
      <div className="min-w-0">
        <Badge variant={status.tone} className="mb-2">{status.label}</Badge>
        <h1 className="break-words text-3xl font-semibold tracking-normal">{assignment.title}</h1>
        <p className="mt-2 break-words text-sm text-muted-foreground">
          {assignment.teamName} · {assignment.assigneeName || assignment.assigneeEmail || "Unassigned"}
        </p>
      </div>
    </div>
  )
}
