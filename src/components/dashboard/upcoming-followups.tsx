import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatDate } from "@/lib/utils";

export interface DashboardFollowUpItem {
  id: string;
  subject: string;
  contactName: string;
  type: string;
  priority: string;
  dueDate: string | null;
}

const PRIORITY_VARIANTS: Record<
  string,
  "default" | "success" | "warning" | "error" | "info" | "gold"
> = {
  Urgent: "error",
  High: "warning",
  Normal: "info",
  Low: "default",
};

export function UpcomingFollowups({
  followUps = [],
}: {
  followUps?: DashboardFollowUpItem[];
}) {
  return (
    <div className="overflow-hidden rounded-xl border border-soft-grey bg-panel-bg shadow-sm">
      <div className="p-5">
        <h2 className="mb-4 text-lg font-bold text-text-primary">
          Upcoming Follow-ups
        </h2>
        {followUps.length ? (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Follow-up</TableHead>
                <TableHead>Contact</TableHead>
                <TableHead className="text-center">Priority</TableHead>
                <TableHead className="text-right">Due</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {followUps.map((f) => (
                <TableRow key={f.id}>
                  <TableCell className="font-medium text-text-primary">
                    {f.subject}
                  </TableCell>
                  <TableCell className="text-text-secondary">
                    {f.contactName}
                  </TableCell>
                  <TableCell className="text-center">
                    <Badge
                      variant={PRIORITY_VARIANTS[f.priority] ?? "default"}
                      className="text-[10px]"
                    >
                      {f.priority}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-right text-xs text-text-muted">
                    {f.dueDate ? formatDate(f.dueDate) : "Unscheduled"}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : (
          <p className="py-8 text-center text-sm text-text-muted">
            No outstanding follow-ups.
          </p>
        )}
      </div>
    </div>
  );
}
