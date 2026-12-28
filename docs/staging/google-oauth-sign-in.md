# OEG Office Google sign-in (local rehearsal)

OEG Office authenticates the existing owner account through Better Auth and
Google. Public sign-up and email/password sign-in are disabled. OAuth is
restricted to the existing user `oneaglewingsgroup@gmail.com`; the verified
Google identity is linked to that user rather than creating a replacement.
The callback and session checks preserve the existing `oeg-office` membership.

## Local Google OAuth setup

Create or use a Google OAuth web application client for local development. Add
`http://localhost:3000` as an authorized JavaScript origin and
`http://localhost:3000/api/auth/callback/google` as an authorized redirect URI.
If the consent screen is in testing mode, add `oneaglewingsgroup@gmail.com` as
an allowed test user. Do not use or copy credentials from a Production client.

Set these values in the existing ignored `.env.local` without replacing other
entries:

- `GOOGLE_CLIENT_ID`: the local OAuth web client ID.
- `GOOGLE_CLIENT_SECRET`: the matching local OAuth web client secret.

Restart `npm run dev` after setting the values. The sign-in page reports which
variable names are missing without showing values. The application uses
`http://localhost:3000` as its local Better Auth origin.

Open `http://localhost:3000/auth/signin`, choose **Continue with Google**, and
select `oneaglewingsgroup@gmail.com`. Better Auth checks Google's verified
email, the server permits only the existing owner identity, and the completion
page confirms the existing `oeg-office` organization before opening the
dashboard. Use the application's sign-out action to end the session.

The normal Better Auth callback URI is `/api/auth/callback/google`. OAuth
credentials are not included in this repository or `.env.example`; no
Production credentials, settings, or deployment are changed by local setup.
