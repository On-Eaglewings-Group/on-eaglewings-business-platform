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

## Invitation-only email/password sign-in

The sign-in page uses Better Auth email/password for existing users. Public
signup is disabled; new collaborators must accept a pending, expiring
administrator invitation bound to their email. The owner identity and owner
membership are preserved. Private clean-development owner bootstrap and
password recovery commands are documented in
[`invitation-only-authentication.md`](./invitation-only-authentication.md).
