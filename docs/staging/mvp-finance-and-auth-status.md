# OEG Office MVP finance and sign-in status

## Finance scope

The sales pipeline records actual income on `opportunities.actual_revenue`.
Project delivery expenses are recorded as one current actual-expense total per
project in the project's existing currency. Reports keep income and expenses
separate and group both by currency; they do not convert between currencies.

Migration `0006_project_actual_expenses` adds a nullable, non-negative
`numeric(14,2)` column. Existing projects stay NULL until a user records an
amount. It is staged in Stage C after `0005_project_tracking_and_actual_revenue`
and before `0004_rls_tenant_isolation`; it reuses the existing project tenant
boundary and adds no table or policy. The migration has not been executed by
this change. Project expense persistence and reporting require the approved
rehearsal migration sequence to reach Stage C.

The staged runner applies Stage C in one transaction. If either migration or
postcondition fails, the transaction rolls the stage back. After a successful
commit, recovery should use the verified rehearsal restore point and reviewed
ledger; do not drop the column or improvise an inverse migration.

## Local Google sign-in

The local sign-in page uses Better Auth Google OAuth and allows only the
existing, verified OEG owner identity. Public registration and password login
remain disabled. The Google callback is
`http://localhost:3000/api/auth/callback/google`.

The sign-in page and configuration endpoint load with OAuth configured, and an
unrestricted local process has connected to the rehearsal with `oeg_app` and
verified TLS using `sslmode=verify-full`. A prior request from the restricted
Codex process failed with `EACCES`/`ENETUNREACH`; it was an execution sandbox
network restriction, not a Neon credential or DNS failure. The Next.js server
has since been restarted outside that restriction. The owner must still
complete the Google account consent in the open browser before an authenticated
session or sign-out can be verified.
