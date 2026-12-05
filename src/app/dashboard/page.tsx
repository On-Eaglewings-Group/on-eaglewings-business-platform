import { AppShell } from "@/components/shell/layout";
import Dashboard from "@/components/dashboard";

const BREADCRUMBS = [
  { label: "Dashboard", href: "/dashboard" },
];

export default function DashboardPage() {
  return (
    <AppShell breadcrumbs={BREADCRUMBS}>
      <Dashboard />
    </AppShell>
  );
}