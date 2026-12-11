# RoseHeal

RoseHeal connects approved doctors with the participating laboratory and pharmacy. The app uses Supabase Auth, Postgres row-level security, and private Supabase Storage. It does not include sample patient, result, catalogue, or stock records.

The application code is prepared for Supabase, but it is not live until a project is configured, the migration is applied, accounts/partners are provisioned, and the end-to-end workflows are verified. Without backend configuration, the app shows a setup notice instead of sample data.

## Run locally

```bash
npm install
cp .env.example .env.local
npm run dev
```

In GitHub Codespaces, start Vite with `npm run dev -- --host 0.0.0.0`, then open port `5173` from the **Ports** tab. Keep the port private; the forwarded preview is available to signed-in Codespace users. `localhost:5173` is only reachable from inside the Codespace.

Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` in `.env.local` using the Supabase project URL and publishable key. The browser key must be the publishable/anon key, not a service-role key, secret key, or personal access token. Add `VITE_VAPID_PUBLIC_KEY` only when browser push is configured. Never expose or commit privileged credentials.

Doctor MDCN/manual review is enabled by default. Set `VITE_DOCTOR_VERIFICATION_REQUIRED=false` only when doctor access should be created immediately without an MDCN entry. The existing MDCN registration and admin approval flow remains available when the flag is restored to `true`.

`/` is the public RoseHeal landing page; its only portal CTA is for doctors and opens `/doctors`. `/doctors` is doctor-only, `/partners` offers separate Fastgate laboratory and Albany Pharmacy entry buttons, and `/admin` is admin-only. Portal shortcuts in the profile menus let signed-in users move between workspaces; `/partners?role=lab` and `/partners?role=pharmacy` open the selected partner sign-in. Unknown paths show a portal-link notice without redirecting to another role. Doctor, laboratory, pharmacy, and administrator sessions use separate browser storage, so different account types can remain signed in simultaneously in the same browser. Signing out clears only the current portal’s session. Admin accounts cannot be clinical or partner accounts.

The light/dark theme switch is available across the public landing page, portal entry and security screens, partner and doctor workspaces, and Admin. The selected theme is remembered on the device and follows the user between portals. CEO-tier Admin users can invite individual Fastgate and Albany staff, suspend or reactivate staff accounts, manage organization availability, and review a partner activity timeline with account attribution and timestamps; that timeline intentionally omits patient and clinical content.

The doctor portal includes a private patient registry with shareable RoseHeal card IDs and doctor-scoped case timelines. Reusing an ID does not expose another doctor's clinical records; existing unlinked cases require identity confirmation before linking. Apply `20261204000000_doctor_patient_registry.sql` before using this feature.

## Supabase setup

1. Apply any unapplied migrations in `supabase/migrations/` to the configured Supabase project in filename order. The admin MFA enforcement migration must be applied before relying on MFA protection for privileged admin database functions. Review `20261130000000_roseheal_platform_controls.sql` and the operations guide before applying the platform controls and notification schema.
2. In Supabase Auth → URL Configuration, set the Site URL to the deployed origin (for example, `https://albanydemo.vercel.app`) and add `https://albanydemo.vercel.app/**` to the allowed Redirect URLs. Add `http://localhost:5173/**` for local development. This app sends sign-in callbacks back to `/doctors`, `/partners`, or `/admin`; configure OAuth providers to use Supabase's `/auth/v1/callback` URL shown in the provider settings.
3. Configure custom SMTP and the Magic Link / Email OTP template to send `{{ .Token }}`. Doctor registration uses an email code to authenticate before collecting the MDCN registration number when `VITE_DOCTOR_VERIFICATION_REQUIRED=true`.
4. Configure the production password policy and test OAuth, email OTP, TOTP enrollment/challenge, private file access, and RLS with separate doctor, lab, and pharmacy accounts.
5. After applying `20261129230000_admin_mfa_enforcement.sql`, deploy the pinned administrator invitation function with `supabase functions deploy admin-invite`. Administrators must enroll a TOTP authenticator on their next sign-in; database capabilities and invitations remain unavailable until AAL2 verification succeeds.
6. After separate partner agreements and after applying the platform-controls migration, provision partner staff from Admin → Partner access → Staff accounts. Activate the contracted organization under **Organizations** before enabling individual accounts. Each person receives a separate email invitation and a role-bound account; do not share partner credentials. The Staff roster shows each account’s last sign-in, and admins can update its display name or suspend/reactivate access. The Activity log records supported partner workflow actions by user and time, without patient names or clinical content. Do not activate organizations or give accounts access until partner onboarding is approved.
7. Provision the initial CEO administrator only for a trusted staff member. Use a dedicated Auth account without a doctor, lab, or pharmacy profile so administrator and clinical access remain separate. After creating that account in Supabase Auth, use the SQL editor to assign its Auth user ID to the built-in CEO tier:

   ```sql
   insert into public.admin_memberships (user_id, tier_id)
   values (
     '<CEO_AUTH_USER_UUID>',
     (select id from public.admin_tiers where name = 'CEO' and is_system)
   )
   on conflict (user_id) do update set tier_id = excluded.tier_id;
   ```

   Existing legacy `carelink_role=admin` metadata does not automatically grant administrator access; provision each trusted membership explicitly. Admin access is determined by database-backed membership, not user-editable metadata or a browser-supplied role. An admin account cannot also have a doctor, lab, or pharmacy profile. After applying the platform-controls migration, only the MFA-verified owner can invite/remove/re-tier admins, edit tiers, transfer ownership, invite partner users, and manage partner activation. Delegated admin permissions cannot grant team or tier management; other capabilities such as doctor review and audit viewing are assigned by the owner.
8. Deploy `admin-invite` and `partner-invite` with JWT verification enabled. Set their required Supabase and app URL secrets server-side. Deploy `notification-delivery` with its worker bearer secret; notification provider and scheduler setup is documented in [platform-operations.md](./docs/platform-operations.md). Never use service-role, Resend, worker, or VAPID private keys in browser code.

## Doctor earnings and Paystack withdrawals

Apply `20261211010000_doctor_wallet_and_spending.sql` to enable the doctor wallet, 5% lab/pharmacy earning rules, immutable wallet ledger and secure withdrawal RPCs. The lab and pharmacy workspaces must record the patient spend amount when results are released or a prescription is dispensed; that amount is what generates the doctor earning.

Apply `20261211020000_doctor_wallet_controls_and_notifications.sql` to enable admin-controlled earning percentages, the $1 standby reserve and USD-to-Naira rate, daily settlement posting, doctor daily reports, and general doctor broadcasts. The migration creates a UTC 23:00 daily report job through `pg_cron`; verify that the project has `pg_cron` enabled.

Set `PAYSTACK_SECRET_KEY` and `APP_URL` as Supabase Edge Function secrets, then deploy `paystack-withdrawal` and `paystack-webhook`. Configure the Paystack webhook URL to `https://YOUR_PROJECT_ID.supabase.co/functions/v1/paystack-webhook` and enable `transfer.success`, `transfer.failed`, and `transfer.reversed` events. Keep the Paystack secret server-side only. Never place it in a `VITE_` variable or browser code.

Deploy `paystack-treasury` for the owner-only Paystack balance view and `doctor-daily-report` for the daily report worker. The notification worker must remain scheduled to process forced email deliveries. General doctor broadcasts are available only to the owner and send an in-app notification plus email to every active doctor.
9. The admin opens `/admin`, reviews the doctor's email and registration number, and selects **Verification completed** only after independently reviewing the registration through an authorized process. The registration number is not automatically checked against MDCN.
10. Set only public Vite variables in the deployment environment, including `VITE_VAPID_PUBLIC_KEY` after push is configured, and redeploy. Test each role-specific link, doctor email verification and pending-review flow, administrator invitation and tier enforcement, admin authorization and approval, partner accounts, OTP/MFA, RLS boundaries, profile photos, notification delivery, realtime updates, and workflow transitions before any real-patient use.

The foundation migration creates the Albany Pharmacy and Fastgate Diagnostic Laboratory organization records as inactive. They cannot receive patient information until intentionally activated. Doctor registration creates a pending account after email verification. Approval changes the account to active; the doctor then completes the existing security setup before accessing the workspace.

## Security and operations

The database policies restrict cases to the doctor and assigned lab/pharmacy; the route links are a UX boundary, not the security boundary. Role-specific routes enforce matching account types and Row Level Security remains authoritative even if a user changes the URL or calls the API directly. Administrator access is separately checked through database-backed memberships and capabilities, and database triggers prevent admin/clinical account overlap. When an account selects authenticator MFA, database policies also require Supabase's `aal2` assurance level. Clinical files and profile photos are stored in separate private buckets and served through short-lived signed URLs. Local environment files are ignored by Git.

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
public/asset/                Landing-page photos and their credits are in docs/image-credits.md
```

## Build and deploy

```bash
npm run build
```

The Vite build is written to `dist/`. Vercel uses the included `vercel.json`; set the Supabase environment variables in the Vercel project before deployment.
