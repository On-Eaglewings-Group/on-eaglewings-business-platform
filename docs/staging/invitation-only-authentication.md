# OEG Office invitation-only authentication

OEG Office uses Better Auth email/password login. The public Better Auth
instance has `emailAndPassword.enabled` and `disableSignUp`; no Google provider
or public account-creation endpoint is configured. Existing browser sessions,
dashboard protection, organization membership checks, role checks and tenant
RLS context remain in place.

## Fixed owner setup or recovery

The fixed owner identity remains in `src/lib/auth/owner-identity.ts`. Initial
setup is a local-only CLI operation against the exact clean-development target
and its least-privilege runtime role. It requires the matching clean runtime URL
in ignored `.env.local`, `BETTER_AUTH_SECRET`, and these explicit arguments:

```powershell
npm run auth:bootstrap-clean-owner -- --confirm-clean-development-owner --environment=clean-development
```

The command prompts twice with terminal echo disabled. It refuses Production,
Vercel, any URL outside the pinned clean-development endpoint, the wrong
database/role, or any existing user, credential, session, verification,
organization, member or invitation. It creates the fixed owner identity and
`oeg-office` owner organization/membership via Better Auth inside one database
transaction, verifies the resulting state, and revokes the temporary session.
It does not create roles, schemas or migrations. Do not run it against the old
rehearsal database.

For the exact existing owner and owner membership, a local administrator can
initiate Better Auth's standard 15-minute, single-use password reset:

```powershell
npm run auth:recover-clean-owner-password -- --confirm-clean-development-owner-recovery --environment=clean-development
```

The script verifies the pinned database, exact owner ID/email, organization and
owner membership, asks Better Auth to issue the reset token and copies the
private URL to the local Windows clipboard. It never prints the URL or a
password. Open the copied local URL and set a private password. Better Auth
hashes the password, consumes the token once, and revokes existing sessions.
The runtime app-role URL is used; the operator URL is not used. Both scripts
are implementation only until an administrator runs them against the approved
clean-development target.

## Collaborator invitations

An OEG admin creates an invitation in Administration. The existing Better Auth
invitation record carries the approved email, organization, role, expiry and
single-use status. The private link is shared out of band only with that email;
there is no paid email service dependency. New invitees enter the invited email,
name and password on `/auth/accept-invitation`. The server locks and validates
the invitation, rejects an existing account or the fixed owner email, and then
uses a private, unmounted Better Auth instance to create the account and accept
the stored invitation in one transaction. The user cannot submit a role or
organization ID. Better Auth verifies the email match, pending state, expiry,
and atomically consumes the invitation while creating the membership. Invited
users with an existing account sign in and use Better Auth's normal
`acceptInvitation` endpoint.

The default invitation lifetime is two days. A canceled, expired, reused,
wrong-email or non-OEG invitation is rejected. Public signup stays disabled;
the invitation route does not provide an unrestricted signup API.

## Runtime requirements

- `OEG_CLEAN_DEVELOPMENT_APP_DATABASE_URL`: exact pinned clean-development
  endpoint/database and `oeg_office_dev_app` runtime role, with
  `sslmode=verify-full&channel_binding=require`.
- `BETTER_AUTH_SECRET`: private secret of at least 32 characters.
- `BETTER_AUTH_URL`: `http://localhost:3000` locally; an HTTPS app origin in a
  hosted environment.
- `NEXT_PUBLIC_BASE_URL`: same public app origin when explicitly configured.

Google variables are not needed for this login flow. No database write or
remote account recovery was performed while implementing this change.
