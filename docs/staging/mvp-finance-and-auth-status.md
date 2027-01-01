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

## Invitation-only Google sign-in

The sign-in page uses Better Auth Google OAuth. Server-side admission requires
Google's verified exact email plus the preserved OEG owner identity, existing
OEG membership, or a pending, unexpired OEG Office invitation. Invitees return
from Google to the existing invitation acceptance flow, which rechecks the
session email and lets Better Auth consume the stored role. Owner bootstrap
and callback setup are documented in
[`invitation-only-authentication.md`](./invitation-only-authentication.md).
