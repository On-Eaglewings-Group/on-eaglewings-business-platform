import Link from "next/link";
import { AppShell } from "@/components/shell/layout";

const BREADCRUMBS = [
  { label: "Overview", href: "/overview" },
];

export default function OverviewPage() {
  return (
    <AppShell breadcrumbs={BREADCRUMBS}>
      <div className="space-y-6">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-text-primary tracking-tight">
              Overview
            </h1>
            <p className="text-text-secondary">
              Business summary and key metrics across all modules.
            </p>
          </div>
        </div>

        <div className="rounded-large border border-soft-grey bg-panel-bg shadow-sm p-6">
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
            <div className="flex-1">
              <h2 className="text-lg font-bold text-text-primary mb-1">
                Welcome to OEG Office
              </h2>
              <p className="text-text-secondary">
                Select a module from the sidebar to begin managing your business operations.
              </p>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {[
            { title: "CRM & Clients", description: "Manage client records and communications", href: "/crm-clients" },
            { title: "Sales Pipeline", description: "Track opportunities and deal stages", href: "/sales-pipeline" },
            { title: "Follow-ups", description: "Manage tasks and scheduled follow-ups", href: "/follow-ups" },
            { title: "Projects", description: "Oversee active projects and deadlines", href: "/projects" },
            { title: "Divisions", description: "View company divisions and teams", href: "/divisions" },
            { title: "Reports", description: "Generate business reports and analytics", href: "/reports" },
          ].map((module) => (
            <Link
              key={module.title}
              href={module.href}
              className="rounded-medium border border-soft-grey bg-panel-bg p-6 hover:bg-champagne-gold/5 transition-colors cursor-pointer group"
            >
              <h3 className="text-base font-semibold text-text-primary group-hover:text-champagne-gold transition-colors">
                {module.title}
              </h3>
              <p className="text-sm text-text-secondary mt-1">{module.description}</p>
            </Link>
          ))}
        </div>
      </div>
    </AppShell>
  );
}