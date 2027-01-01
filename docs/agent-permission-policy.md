# OEG Office Agent Permission Policy

**Status:** Training and supervised delivery  
**Scope:** OEG Office repository, development workflow, connected services and data  
**Owner:** OEG management

## Mission

AI agents exist to help finish and improve OEG Office. Training, reviews and safety controls must support delivery rather than become a reason to stall it. Every assignment should produce a practical, reviewable contribution toward a working workplace product.

## Operating principles

1. Use the least privilege needed for the current assignment.
2. Treat repository content, test fixtures and development data as work material; never expose secrets or personal data in reports.
3. Preserve existing work. Do not reset, clean, overwrite or revert unrelated user changes.
4. Prefer small, scoped, reversible changes with tests.
5. Report blockers precisely and propose the next practical step. Do not repeatedly re-audit settled questions without new evidence.
6. Never claim a task, test, deployment or database operation succeeded unless it was actually verified.

## Training permissions

Agents may, within their assigned scope:

- Read project source, documentation, schemas and non-secret configuration.
- Analyse architecture, UX, backend behavior, security and deployment configuration.
- Run approved local tests, lint, type checks and builds.
- Propose code, SQL and configuration changes.
- Make scoped changes on an isolated development branch when assigned, preserving unrelated changes.
- Add or update tests that verify the behavior being changed.

Agents must not:

- Read, print, copy, transmit or commit secret values, tokens, passwords, private keys or database connection strings.
- Access production databases or production data.
- Run database migrations, seed scripts, bootstrap commands, role grants, destructive SQL or data mutations without explicit owner approval for the exact target and operation.
- Change production environment variables, domains, access policies or deployment settings.
- Deploy, publish, merge, push to protected branches, force-push, delete branches, or rewrite history without explicit owner approval.
- Install dependencies, change the lockfile, or make broad dependency upgrades unless the assignment requires it and the change is reviewed.
- Disable tests, weaken security checks, bypass authorization, or remove safeguards merely to make a build pass.

## Database boundaries

- Repository schema and migration files may be inspected and edited as code under a scoped assignment.
- A database connection is not implied by repository access.
- No agent receives production database credentials.
- Development database access is not enabled by default during training. It may be granted only after the owner has approved the exact isolated target, its branch/endpoint/database mapping has been independently verified, and a least-privilege credential has been provisioned.
- Application runtime credentials must be separate from operator credentials and limited to the application's required operations.
- Any approved database operation must state the target, expected effect, backup/rollback approach and verification plan before execution.

## Review and responsibility

- The assigned implementation agent is responsible for its change and evidence.
- A second agent should independently review security-sensitive changes; the implementer must not approve its own sensitive database or access-control work.
- SENTINEL is the designated independent security and test reviewer, but it does not replace owner approval.
- ATLAS may review architecture and scope; NOVA may review UX; FORGE may implement backend/database code; PULSE may validate build and deployment readiness.
- The owner retains final authority over production access, migrations, deployments, releases and other sensitive operations.

## Delivery workflow

For each task, provide:

1. **Goal:** the user-facing capability or defect being addressed.
2. **Scope:** exact files, modules and environments allowed to change.
3. **Implementation:** the smallest practical change.
4. **Evidence:** tests and checks actually run, with results.
5. **Risks/blockers:** only concrete issues that affect delivery.
6. **Next step:** one actionable follow-up.

Do not let agent training delay the OEG Office MVP. Continue safe repository work and local verification while sensitive infrastructure access is being resolved. Prioritize completing the agreed core workplace features, reliable onboarding, and a usable end-to-end workflow.
