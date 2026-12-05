import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

export interface RecentAccountItem {
  id: string;
  name: string;
  accountType: string;
  accountStatus: string;
}

const STATUS_LABELS: Record<string, string> = {
  active: "Active",
  inactive: "Inactive",
  prospect: "Prospect",
  archived: "Archived",
};

const STATUS_VARIANTS: Record<
  string,
  "default" | "success" | "warning" | "error" | "info" | "gold"
> = {
  active: "success",
  inactive: "default",
  prospect: "warning",
  archived: "default",
};

export function RecentClients({
  accounts = [],
}: {
  accounts?: RecentAccountItem[];
}) {
  return (
    <div className="overflow-hidden rounded-xl border border-soft-grey bg-panel-bg shadow-sm">
      <div className="p-5">
        <h2 className="mb-4 text-lg font-bold text-text-primary">
          Recent Accounts
        </h2>
        {accounts.length ? (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Account</TableHead>
                <TableHead>Type</TableHead>
                <TableHead className="text-center">Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {accounts.map((account) => (
                <TableRow key={account.id}>
                  <TableCell className="font-medium text-text-primary">
                    {account.name}
                  </TableCell>
                  <TableCell className="capitalize text-text-secondary">
                    {account.accountType}
                  </TableCell>
                  <TableCell className="text-center">
                    <Badge
                      variant={STATUS_VARIANTS[account.accountStatus] ?? "default"}
                    >
                      {STATUS_LABELS[account.accountStatus] ?? account.accountStatus}
                    </Badge>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : (
          <p className="py-8 text-center text-sm text-text-muted">
            No accounts created yet.
          </p>
        )}
      </div>
    </div>
  );
}
