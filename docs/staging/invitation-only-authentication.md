# OEG Office Google authentication

OEG Office authenticates through Google using Better Auth 1.7.28. The regular
sign-in page has no password fields. Email/password authentication is disabled.
Google account creation is guarded server-side by Better Auth's
`user.validateUserInfo`: Google must assert `email_verified: true`, the Google
email must exactly match the candidate OEG identity, and the candidate must be
the preserved owner, an existing OEG member, or the exact recipient of a
pending, unexpired OEG Office invitation. A provider account cannot link to a
different email. An unknown Google account without an OEG membership or valid
invitation is rejected before a session is issued.

## Existing owner

The fixed owner identity remains in `src/lib/auth/owner-identity.ts`. The
private owner bootstrap command is still the only supported first provisioning
path for an empty clean-development auth database:

```powershell
npm run auth:bootstrap-clean-owner -- --confirm-clean-development-owner --environment=clean-development
```

It requires the pinned clean-development runtime URL and `BETTER_AUTH_SECRET`
in ignored `.env.local`, and it refuses any nonempty auth state. It provisions
the existing owner ID and OEG owner organization/membership in its guarded
transaction. After provisioning, the owner signs in with the exact Google
account email. Better Auth links that verified Google identity to the existing
owner row; the owner ID and membership are preserved. There is no public owner
signup or password-recovery flow.

## Collaborator invitations

An OEG administrator creates a Better Auth organization invitation and shares
its opaque link out of band with the invited address. A new invitee follows
`/auth/accept-invitation` and continues with Google. The server checks that the
fresh Google profile is verified, the email exactly matches a pending,
unexpired invitation for `oeg-office`, and then permits the OAuth-created
account. The callback returns to `/auth/complete?invitationId=...`; the
session-bound acceptance route rechecks the same invitation and exact session
email and lets Better Auth consume it and create the stored-role membership.
An existing user follows the same invite link, signs in through Google and
accepts the invitation with that authenticated session. The client cannot
submit a role or organization ID.

Invalid, expired, canceled, reused, wrong-email or non-OEG invitations fail
closed. A valid invitation is the administrator's explicit approval for the
otherwise-new Google account. OEG owner identity checks remain separate from
ordinary invitations. Organization membership, role checks, tenant transaction
context, RLS, protected routes, session handling and rate limits remain
enabled.

## Runtime configuration

- `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`: the existing Google OAuth Web
  application credentials. Keep them in ignored `.env.local` locally and
  protected hosting environment variables; never commit or log them.
- `BETTER_AUTH_SECRET`: private Better Auth secret (at least 32 characters).
- `BETTER_AUTH_URL`: canonical app origin. Local development uses
  `http://localhost:3000`; hosted deployments use their exact HTTPS origin.
- `NEXT_PUBLIC_BASE_URL`: optional browser origin; if configured, it must match
  `BETTER_AUTH_URL`.
- `OEG_CLEAN_DEVELOPMENT_APP_DATABASE_URL`: only for the approved clean-dev
  local target, with its pinned runtime role and verified TLS settings.

The callback registered with Google is
`<BETTER_AUTH_URL>/api/auth/callback/google`. For local development the exact
callback is `http://localhost:3000/api/auth/callback/google`. Register the
exact Preview or production callback separately in Google Cloud; do not use a
wildcard callback.

No provider secrets are included in this repository. No database schema,
database records, roles, grants, deployments or production settings were
changed by this authentication implementation.
