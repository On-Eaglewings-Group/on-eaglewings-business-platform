import Dashboard from "@/components/dashboard";
import { AppShell } from "@/components/shell/layout";

export default function Home() {
  return (
    <AppShell breadcrumbs={[{ label: "Dashboard", href: "/" }]}>
      <Dashboard />
    </AppShell>
  );
}