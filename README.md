# RoseHeal

RoseHeal connects doctors with participating laboratories and pharmacies. The app uses Supabase Auth, Postgres row-level security, and private Supabase Storage. It does not include sample patient, result, catalogue, or stock records.

The application code is prepared for Supabase, but it is not live until a project is configured, the migration is applied, accounts/partners are provisioned, and the end-to-end workflows are verified. Without backend configuration, the app shows a setup notice instead of sample data.

## Run locally

```bash
npm install
cp .env.example .env.local
npm run dev
```

In GitHub Codespaces, start Vite with `npm run dev -- --host 0.0.0.0`, then open port `5173` from the **Ports** tab. Keep the port private; the forwarded preview is available to signed-in Codespace users. `localhost:5173` is only reachable from inside the Codespace.

Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` in `.env.local` using the Supabase project URL and publishable key. The browser key must be the publishable/anon key, not a service-role key, secret key, or personal access token. Add `VITE_VAPID_PUBLIC_KEY` only when browser push is configured. Never expose or commit privileged credentials.

Doctors can create an account through a configured OAuth provider and enter their workspace immediately after sign-in. Email verification and Admin approval are not access gates. MDCN is optional and is reserved for later manual credential review; supplying it does not change workspace access. Admin suspension remains enforced. Doctor referral links record attribution only.

`/` is the public RoseHeal landing page; its only portal CTA is for doctors and opens `/doctors`. `/doctors` is doctor-only, `/partners` offers separate Fastgate laboratory and Albany Pharmacy entry buttons, and `/admin` is admin-only. Portal shortcuts in the profile menus let signed-in users move between workspaces; `/partners?role=lab` and `/partners?role=pharmacy` open the selected partner sign-in. Unknown paths show a portal-link notice without redirecting to another role. A single Supabase Auth identity can hold multiple independently granted portal memberships. Partner and Admin memberships require an authorized invitation; the selected URL or portal context never grants access. Signing out ends the shared session across portals.

Sign-in supports an expiring QR approval flow for doctor, partner, and administrator browsers. Start QR sign-in on the browser, then from a signed-in phone open Profile → Linked devices → Link a device, scan, and explicitly approve the requested workspace. Administrator approvals require a phone session verified with TOTP; browser access still passes through the normal administrator MFA gate. The account’s Linked devices section lists paired browsers and can revoke their refresh sessions; an already-issued access token may remain valid until it expires. Apply `20261228010000_qr_signin_linked_devices.sql` and deploy the `qr-signin` Edge Function before enabling this flow.

The light/dark theme switch is available across the public landing page, portal entry and security screens, partner and doctor workspaces, and Admin. The selected theme is remembered on the device and follows the user between portals. The Admin sidebar’s navy is the primary app and card surface; existing decorative card treatments remain. CEO-tier Admin users can invite individual Fastgate and Albany staff, suspend or reactivate staff accounts, remove a single workspace membership without deleting the shared identity, manage organization availability, and review a partner activity timeline with account attribution and timestamps; that timeline intentionally omits patient and clinical content.

The doctor portal includes a private patient registry with shareable RoseHeal card IDs, doctor-scoped case timelines, patient locations, and private patient photos. Patient records are organized into Profile, Settings, and My Health sections, where doctors can start lab requests and prescriptions, add append-only private comments, and record append-only reports with an optional private PDF or image. Patient comments and reports are visible only to the doctor who owns that profile; they are not shared with other doctors, labs, or pharmacies. Reusing a card links the doctor’s own profile to the shared identity; it never exposes another doctor's clinical records. Existing unlinked cases require identity confirmation before linking. See [the patient-data architecture note](./docs/patient-data-architecture.md), and apply `20261204000000_doctor_patient_registry.sql`, `20261225010000_patient_profile_comments_and_reports.sql`, and intervening patient registry migrations before using this feature.

Lab requests and prescriptions may include attachments of handwritten orders. The lab records results against the tests transcribed from an attachment; the pharmacy reviews handwritten prescriptions with the doctor before dispensing. Pharmacy and lab catalogue imports accept CSV files exported from Excel, not native `.xlsx` workbooks. Imports validate the complete file, reject duplicate catalogue keys, show a paginated preview, and save in one bulk operation. Medicine matching uses normalized exact medicine/strength names; lab matching uses normalized exact test names, not fuzzy guesses. Blank optional values preserve existing prices or turnaround settings. Existing availability is preserved; new entries are available to doctors by default. Pharmacy imports never change an existing quantity.

Inventory is intentionally availability-only for now: pharmacy quantity counts and adjustment controls are commented out in the interface, not removed, and the database quantity field remains available for a future approved workflow. Attendants can mark individual tests or medicines unavailable; doctors only see active catalogue entries. AI-assisted catalogue review is not enabled.

## Supabase setup

1. For a new project, apply migrations in filename order through `20261221120000_attachment_orders_catalogue_progress.sql`, then pause before `20261223164500_ceo_only_admin_team.sql`. Provision the initial CEO as described in step 6 before applying that migration and the remaining migrations. The admin MFA enforcement migration must be applied before relying on MFA protection for privileged admin database functions. Review `20261130000000_roseheal_platform_controls.sql`, `20261214000000_multi_portal_memberships_and_doctor_referrals.sql`, and the operations guide before applying the platform controls and notification schema.
2. In Supabase Auth → URL Configuration, set the Site URL to `https://rossheal.com` and allow both `https://rossheal.com/**` and `https://www.rossheal.com/**` as Redirect URLs because the production site redirects the apex domain to `www`. Add `http://localhost:5173/**` for local development. This app sends sign-in callbacks back to `/doctors`, `/partners`, or `/admin`; configure OAuth providers to use Supabase's `/auth/v1/callback` URL shown in the provider settings.
3. Configure and test the Google, Apple, and Microsoft OAuth providers used by the app. A new doctor is provisioned as active on the first successful OAuth sign-in; do not disable Supabase email-confirmation settings globally.
4. Configure the production password policy and test OAuth, TOTP enrollment/challenge, private file access, and RLS with separate test identities and a test identity that has multiple portal memberships.
5. After applying `20261129230000_admin_mfa_enforcement.sql`, deploy the pinned administrator invitation function with `supabase functions deploy admin-invite`. Administrators must enroll a TOTP authenticator on their next sign-in; database capabilities and invitations remain unavailable until AAL2 verification succeeds.
6. Provision the initial CEO administrator only for a trusted staff member, after applying migrations through `20261221120000_attachment_orders_catalogue_progress.sql` and before applying `20261223164500_ceo_only_admin_team.sql`. Admin access is determined by an explicit membership, not self-signup. After creating that account in Supabase Auth, use the SQL editor to assign its Auth user ID to the built-in CEO tier:

   ```sql
   insert into public.admin_memberships (user_id, tier_id)
   values (
     '<CEO_AUTH_USER_UUID>',
     (select id from public.admin_tiers where name = 'CEO' and is_system)
   )
   on conflict (user_id) do update set tier_id = excluded.tier_id;
   ```

   Existing legacy `carelink_role=admin` metadata does not automatically grant administrator access; provision each trusted membership explicitly. A user may hold Admin and clinical/partner memberships on the same Auth identity, but each grant must be issued through its authorized workflow. After applying `20261223164500_ceo_only_admin_team.sql` and confirming there is exactly one owner-tier administrator, apply the remaining migrations in filename order. Only the MFA-verified owner can invite/remove/re-tier admins, edit tiers, transfer ownership, invite partner users, and manage partner activation. Delegated admin permissions cannot grant team or tier management; other capabilities such as doctor review and audit viewing are assigned by the owner.
7. Deploy `admin-invite`, `admin-delete-account`, and `partner-invite` with JWT verification enabled. Set their required Supabase and app URL secrets server-side. Deploy `notification-delivery` with its worker bearer secret; notification provider and scheduler setup is documented in [platform-operations.md](./docs/platform-operations.md). Deploy `qr-signin` after applying `20261228010000_qr_signin_linked_devices.sql`; its `APP_URL` must match the browser origin users actually reach after redirects (`https://www.rossheal.com` in production), and that origin must be in Supabase Auth's Redirect URLs. The Vercel Permissions-Policy must allow `camera=(self)` for the in-app QR scanner. Never use service-role, Resend, worker, or VAPID private keys in browser code.
8. After separate partner agreements and after applying the platform-controls and multi-portal migrations and deploying `partner-invite`, provision partner staff from Admin → Partner access → Staff accounts. Activate the contracted organization under **Organizations** before enabling individual accounts. New users receive an email invitation; an existing Auth identity can be granted an additional partner membership by the owner. Never share credentials. The Staff roster shows each account’s last sign-in, and admins can update its display name or suspend/reactivate access. Do not activate organizations or give accounts access until partner onboarding is approved.

## Doctor earnings and Paystack withdrawals

Apply `20261211010000_doctor_wallet_and_spending.sql` to enable the doctor wallet, 5% lab/pharmacy earning rules, immutable wallet ledger and secure withdrawal RPCs. The lab and pharmacy workspaces must record the patient spend amount when results are released or a prescription is dispensed; that amount is what generates the doctor earning.

Apply `20261211020000_doctor_wallet_controls_and_notifications.sql` to enable admin-controlled earning percentages, the $1 standby reserve and USD-to-Naira rate, daily settlement posting, doctor daily reports, and general doctor broadcasts. The migration creates a UTC 23:00 daily report job through `pg_cron`; verify that the project has `pg_cron` enabled.

Set `PAYSTACK_SECRET_KEY` and `APP_URL` as Supabase Edge Function secrets, then deploy `paystack-withdrawal` and `paystack-webhook`. Configure the Paystack webhook URL to `https://YOUR_PROJECT_ID.supabase.co/functions/v1/paystack-webhook` and enable `transfer.success`, `transfer.failed`, and `transfer.reversed` events. Keep the Paystack secret server-side only. Never place it in a `VITE_` variable or browser code.

Deploy `paystack-treasury` for the owner-only Paystack balance view and `doctor-daily-report` for the daily report worker. The notification worker must remain scheduled to process forced email deliveries. General doctor broadcasts are available only to the owner and send an in-app notification plus email to every active doctor.
9. Admin credential review is a separate manual governance process. MDCN remains optional and does not gate clinical workspace access.
10. Set only public Vite variables in the deployment environment, including `VITE_VAPID_PUBLIC_KEY` after push is configured, and redeploy. Test each role-specific link, immediate doctor provisioning, administrator invitation and tier enforcement, partner accounts, TOTP/MFA, RLS boundaries, profile photos, notification delivery, realtime updates, and workflow transitions before any real-patient use.

The foundation migration creates the Albany Pharmacy and Fastgate Diagnostic Laboratory organization records as inactive. They cannot receive patient information until intentionally activated. Doctors are provisioned as active at first successful OAuth sign-in. They complete any configured security setup before accessing the workspace; credential checks remain a separate manual responsibility and do not block access.

## Security and operations

The database policies restrict cases to the doctor and assigned lab/pharmacy. The route and client portal context are not authorization: every request is checked against the caller’s database-backed membership, and Admin capabilities are checked independently. Partner/Admin access is invitation-only, and doctor referrals do not skip email or Admin review. When an account selects authenticator MFA, database policies also require Supabase's `aal2` assurance level. Clinical files and profile photos are stored in separate private buckets and served through short-lived signed URLs. Local environment files are ignored by Git.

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
