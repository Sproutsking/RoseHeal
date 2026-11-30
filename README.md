# RoseHeal

RoseHeal connects approved doctors with the participating laboratory and pharmacy. The app uses Supabase Auth, Postgres row-level security, and private Supabase Storage. It does not include sample patient, result, catalogue, or stock records.

The application code is prepared for Supabase, but it is not live until a project is configured, the migration is applied, accounts/partners are provisioned, and the end-to-end workflows are verified. Without backend configuration, the app shows a setup notice instead of sample data.

## Run locally

```bash
npm install
cp .env.example .env.local
npm run dev
```

Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` in `.env.local` using the Supabase project URL and publishable key. The browser key must be the publishable/anon key, not a service-role key, secret key, or personal access token. Never expose or commit privileged credentials.

Use only the dedicated entry links: `/doctors` is doctor-only, `/partners` offers separate Fastgate laboratory and Albany Pharmacy buttons, and `/admin` is admin-only. Portal shortcuts in the profile menus let signed-in users move between workspaces; `/partners?role=lab` and `/partners?role=pharmacy` open the selected partner sign-in. There is no central entry page: `/` and unknown paths show a portal-link notice without redirecting to another role. Doctor, laboratory, pharmacy, and administrator sessions use separate browser storage, so different account types can remain signed in simultaneously in the same browser. Signing out clears only the current portal’s session. Admin accounts cannot be clinical or partner accounts.

## Supabase setup

1. Apply any unapplied migrations in `supabase/migrations/` to the configured Supabase project in filename order. The admin MFA enforcement migration must be applied before relying on MFA protection for privileged admin database functions.
2. In Supabase Auth → URL Configuration, set the Site URL to the deployed origin (for example, `https://albanydemo.vercel.app`) and add `https://albanydemo.vercel.app/**` to the allowed Redirect URLs. Add `http://localhost:5173/**` for local development. This app sends sign-in callbacks back to `/doctors`, `/partners`, or `/admin`; configure OAuth providers to use Supabase's `/auth/v1/callback` URL shown in the provider settings.
3. Configure custom SMTP and the Magic Link / Email OTP template to send `{{ .Token }}`. Doctor registration uses an email code to authenticate before collecting the MDCN registration number.
4. Configure the production password policy and test OAuth, email OTP, TOTP enrollment/challenge, private file access, and RLS with separate doctor, lab, and pharmacy accounts.
5. After applying `20261129230000_admin_mfa_enforcement.sql`, deploy the pinned administrator invitation function with `supabase functions deploy admin-invite`. Administrators must enroll a TOTP authenticator on their next sign-in; database capabilities and invitations remain unavailable until AAL2 verification succeeds.
6. After separate partner agreements, invite each partner user in Supabase Auth. In the SQL editor, activate only the contracted organizations and associate the invited Auth user IDs with their organizations. Example (replace the IDs with the invited users' Auth UUIDs):

   ```sql
   update public.organizations set active = true where slug = 'fastgate-gwarinpa';
   update public.organizations set active = true where slug = 'albany-gwarinpa';

   insert into public.profiles (id, role, organization_id, display_name, verification_status)
   values
     ('<FASTGATE_AUTH_USER_UUID>', 'lab',
       (select id from public.organizations where slug = 'fastgate-gwarinpa'),
       'Fastgate staff', 'active'),
     ('<ALBANY_AUTH_USER_UUID>', 'pharmacy',
       (select id from public.organizations where slug = 'albany-gwarinpa'),
       'Albany staff', 'active');
   ```

   The angle-bracketed UUID values are placeholders; replace them with real Auth user UUIDs before executing the SQL.
   Do not activate organizations or give accounts access until partner onboarding is approved. After partner staff finish security setup, they can populate their lab catalogue and pharmacy stock in the app.
6. Provision the initial CEO administrator only for a trusted staff member. Use a dedicated Auth account without a doctor, lab, or pharmacy profile so administrator and clinical access remain separate. After creating that account in Supabase Auth, use the SQL editor to assign its Auth user ID to the built-in CEO tier:

   ```sql
   insert into public.admin_memberships (user_id, tier_id)
   values (
     '<CEO_AUTH_USER_UUID>',
     (select id from public.admin_tiers where name = 'CEO' and is_system)
   )
   on conflict (user_id) do update set tier_id = excluded.tier_id;
   ```

   Existing legacy `carelink_role=admin` metadata does not automatically grant administrator access; provision each trusted membership explicitly. Admin access is determined by database-backed membership, not user-editable metadata or a browser-supplied role. An admin account cannot also have a doctor, lab, or pharmacy profile. The CEO can invite admins, edit non-CEO tier names/rank/capabilities, and change team memberships. The CEO tier stays protected as the top position; only the CEO can manage tier definitions, while database functions enforce team hierarchy and capability checks. The initial `Super Admin` tier is the manager rank below CEO, with dashboard, doctor review, and team management access. The overview includes account/partner metrics and a recent audit trail for approvals and administrator changes.
7. Deploy the `admin-invite` Edge Function with JWT verification enabled (enabled in `supabase/config.toml`). Set its `APP_URL` to the exact deployed origin and `SUPABASE_SERVICE_ROLE_KEY` as a server-side function secret; never use either value in a `VITE_` variable or browser code. The function invites team members, checks the caller's `manage_team` capability, and assigns the selected tier.
8. The admin opens `/admin`, reviews the doctor's email and registration number, and selects **Verification completed** only after independently reviewing the registration through an authorized process. The registration number is not automatically checked against MDCN.
9. Set only the two public Vite variables in the deployment environment and redeploy. Test each role-specific link, doctor email verification and pending-review flow, administrator invitation and tier enforcement, admin authorization and approval, partner accounts, OTP/MFA, RLS boundaries, file upload, realtime updates, and workflow transitions before any real-patient use.

The foundation migration creates the Albany Pharmacy and Fastgate Diagnostic Laboratory organization records as inactive. They cannot receive patient information until intentionally activated. Doctor registration creates a pending account after email verification. Approval changes the account to active; the doctor then completes the existing security setup before accessing the workspace.

## Security and operations

The database policies restrict cases to the doctor and assigned lab/pharmacy; the route links are a UX boundary, not the security boundary. Role-specific routes enforce matching account types and Row Level Security remains authoritative even if a user changes the URL or calls the API directly. Administrator access is separately checked through database-backed memberships and capabilities, and database triggers prevent admin/clinical account overlap. When an account selects authenticator MFA, database policies also require Supabase's `aal2` assurance level. Files are stored in a private bucket and served through short-lived signed URLs. Local environment files are ignored by Git.

This repository is the application layer, not a substitute for partner agreements, clinical governance, regulator-approved verification, a privacy impact assessment, Nigerian health-data compliance review, incident response, backups, or operational monitoring. Do not onboard real patients until these and the deployment checks are complete.

## Project structure

```text
src/
  App.jsx                    Supabase session, account and workspace routing
  components/                Shared shell, attachments and UI
  data/config.js             Labels and navigation
  data/workspace.js          Supabase workspace reads and writes
  features/                  Auth, security setup and role workspaces
  lib/supabase.js            Environment-based Supabase client
  styles.css                 Shared styles
supabase/migrations/         Database schema, RLS and storage policies
supabase/functions/          Server-side administrator invitation function
```

## Build and deploy

```bash
npm run build
```

The Vite build is written to `dist/`. Vercel uses the included `vercel.json`; set the Supabase environment variables in the Vercel project before deployment.
