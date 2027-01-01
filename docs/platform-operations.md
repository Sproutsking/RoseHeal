# RoseHeal platform operations

This note separates code changes from the production steps that still require project access or provider credentials. Never commit secrets or put privileged keys in browser environment variables.

## Implemented in the application

- `/` is a public RoseHeal overview with only a doctor registration CTA. The doctor link opens `/doctors`; partner and admin entries are not advertised there.
- `/partners` remains invitation-only. The CEO dashboard can invite individual Fastgate or Albany staff, view their last sign-in, edit their display name, suspend/reactivate accounts, rename organizations, and activate/deactivate partner workspaces. Inactive partner accounts cannot access workflows.
- Doctor, laboratory, pharmacy, and Admin access are stored as independent memberships on one Auth identity. The portal selected by the browser is only a context selector; database functions and RLS still require a matching active membership. Only an MFA-verified owner can grant partner or Admin access.
- Removing a clinical workspace membership revokes only that role and preserves the shared Auth identity, medical history, and any other portal memberships.
- Active doctors can copy a unique referral link from the profile menu. It records referral attribution only. New doctors enter the workspace after OAuth sign-in without email verification or Admin approval. MDCN is optional and handled through separate manual credential review; suspended accounts remain blocked.
- Partner activity is recorded for diagnostic-request status changes, results release, pharmacy prescription status changes and messages, catalogue changes, and stock changes. The CEO-only Activity log shows actor, organization, action, and timestamp; it deliberately excludes patient details, clinical notes, message content, and result values. The log starts collecting entries after this migration is applied.
- A device-wide light/dark preference and theme switch are available on the public landing page, portal entry/security screens, doctor and partner workspaces, and Admin.
- The database migration makes admin team invitations, removals, tier assignments, tier creation/edits, partner provisioning, and partner activation CEO-only, guarded by Admin MFA. Non-owner tiers cannot grant themselves team or tier management. Doctor-review and audit-view permissions can be delegated separately.
- Admin → Team groups pending invitations separately from email-confirmed accounts and shows online status from an authenticated dashboard heartbeat (active within the last two minutes); offline members show their last dashboard activity or Auth sign-in. This requires `20261213000000_admin_team_presence.sql`. Existing Auth accounts can be added without sending a duplicate invitation email; they keep their current sign-in credentials.
- The owner tier keeps its full privileges; its displayed name can be changed (for example, from “CEO” to “Owner”). Ownership transfer is atomic and limited to an existing admin with a verified email and enrolled authenticator; the outgoing owner is moved to a selected non-owner tier.
- Doctors and admin users can upload private JPEG, PNG, or WebP profile photos up to 5 MB. Partner accounts can edit their own display name but do not get photo upload. Clinical attachments remain in their separate private bucket.
- The doctor registry issues a random RoseHeal card ID and stores a separate doctor-owned profile and case timeline for each doctor. A patient may present the same card ID to another doctor, but only that doctor’s own profile, cases, results, prescriptions, and notes are visible. Linking a card never imports another doctor’s clinical data. Older cases remain unlinked until a doctor confirms the patient identity; matching is never done by name alone.
- Prescription messages continue to use Supabase Realtime. Database triggers create private, in-app notifications for supported workflow events. Email and push are opt-in and contain generic text only, not patient or clinical details.
- Email delivery uses Resend; browser push uses Web Push/VAPID. Delivery is queued with retries and provider secrets are read only by the server-side worker.

## Apply database changes

1. Review `supabase/migrations/20261130000000_roseheal_platform_controls.sql`, `supabase/migrations/20261204000000_doctor_patient_registry.sql`, `supabase/migrations/20261213000000_admin_team_presence.sql`, `supabase/migrations/20261214000000_multi_portal_memberships_and_doctor_referrals.sql`, and any other later forward-only fixes.
2. Apply all unapplied migrations to the intended Supabase project, in timestamp order, only after backing up the database and confirming the target project. These migrations are not applied to production by this code change.
   The platform-controls migration defines `admin_list_partner_sites()` and creates the private `profile-avatars` bucket, its 5 MB image restrictions, and its access policies. If Admin shows a `PGRST202` error for `admin_list_partner_sites` or profile uploads report that the bucket is missing, verify that this migration ran successfully in the same project used by the app. After applying it, refresh PostgREST's schema cache with `NOTIFY pgrst, 'reload schema';` if the RPC is still not visible, then refresh the dashboard.
3. Confirm the migration completes, the notification table is in the `supabase_realtime` publication, and the CEO has an enrolled, verified TOTP factor.
4. Existing partner organizations are inactive unless already activated. Use the CEO dashboard’s Partner access → Organizations section to activate them only after the partner is approved. Then invite individual staff from Staff accounts; do not share credentials. When inviting an existing Auth user, confirm only the requested role and organization were added.
5. Test CEO and non-CEO accounts separately: team-management RPCs must fail for every non-owner tier, and doctor review must follow the configured capability. Verify that only the CEO can list, activate, suspend, or invite partner staff and read the partner activity log.
6. Test one Auth user with doctor, lab, pharmacy, and Admin memberships. Confirm each portal link opens only its corresponding authorized workspace, removing or suspending one membership does not grant another role, and changing the URL or client portal context cannot bypass RLS.
7. Test a doctor's referral link from a separate account: referral attribution should be stored without blocking immediate workspace access. Confirm suspended doctors cannot use the clinical workspace.
8. After applying the team-presence migration, verify that an Admin visiting the dashboard becomes online, goes offline within two minutes after leaving, and that accepted accounts with no recorded dashboard heartbeat show their last sign-in instead.

## Deploy Edge Functions

After applying the migrations, deploy:

```sh
supabase functions deploy admin-invite
supabase functions deploy admin-delete-account
supabase functions deploy partner-invite
supabase functions deploy notification-delivery
supabase functions deploy qr-signin
```

Keep JWT verification enabled for `admin-invite` and `partner-invite`. `notification-delivery` intentionally uses a separate worker bearer secret because a scheduled worker is not a user session; never expose that secret to the browser. The administrator invitation function's authorization is additionally enforced by database RPCs.

The invitation functions require the server-side `APP_URL`, `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` secrets. The `qr-signin` function requires `APP_URL`, `SUPABASE_URL`, and `SUPABASE_SERVICE_ROLE_KEY`; `APP_URL` must match the deployed app origin exactly. Its gateway JWT verification is disabled for unauthenticated browser polling, but the function only releases a one-time sign-in token after validating the high-entropy pairing secret and the phone-approved request. Never use the service-role key in a `VITE_` variable.

Linked-device revocation deletes the matching Supabase Auth `auth.sessions` row to invalidate refresh for that device. Because `auth.sessions` is an Auth-managed internal table, validate this migration against the deployed Supabase Auth version and database role before production use; an already-issued access token can remain valid until it expires.

## Configure notification secrets and providers

Set these Supabase Edge Function secrets (values are provisioned by the project owner; none belong in source control):

| Secret | Purpose |
|---|---|
| `APP_URL` | Exact public RoseHeal origin used in email links and auth redirects |
| `SUPABASE_URL` | Supabase project URL |
| `SUPABASE_SERVICE_ROLE_KEY` | Server-side database and Auth administration for edge functions |
| `NOTIFICATION_WORKER_SECRET` | Long random bearer secret for the scheduled worker; use a different value from all Supabase keys |
| `RESEND_API_KEY` | Resend server API key |
| `RESEND_FROM_EMAIL` | Verified sender identity, e.g. `RoseHeal <notifications@your-verified-domain>` |
| `VAPID_PUBLIC_KEY` | Web Push application-server public key |
| `VAPID_PRIVATE_KEY` | Web Push application-server private key; server-side only |
| `VAPID_SUBJECT` | Contact URI for the push application server, such as `mailto:security@your-domain` |

Verify the sender domain with Resend before enabling email. Generate a project-specific VAPID pair at `/vapid-key-generator.html` and immediately store it safely: configure the public key as the website's `VITE_VAPID_PUBLIC_KEY` environment variable and as Supabase's `VAPID_PUBLIC_KEY`; configure the private key only as Supabase's `VAPID_PRIVATE_KEY`. The generator works locally in the browser and does not send or save the keys. Never place the private key in the public folder, frontend code, or any `VITE_` variable. Redeploy the website after changing its public Vite variable.

Configure a scheduler (Supabase Cron with a secret held in Supabase Vault, or a trusted external scheduler) to send an authenticated `POST` to the `notification-delivery` Edge Function on a short interval, for example once per minute. Its header must be `Authorization: Bearer <NOTIFICATION_WORKER_SECRET>`. Do not place the secret in a public URL, frontend code, or committed SQL. Confirm successful delivery and retry behavior with test accounts before asking users to enable email or push.

## Storage plan and usage monitoring

Keep clinical attachments and images in the existing private Supabase Storage buckets for now. Do not add Cloudflare R2 or Cloudinary until measured database, storage, or egress use justifies the added service and migration work. Review current plan limits, project activity/pause status, and backup/export options in the Supabase dashboard regularly; confirm a recoverable backup process rather than assuming the current plan includes one.

## Production verification

- Sign in as CEO with AAL2 and invite one lab and one pharmacy test account from Admin → Partner access.
- Confirm each invitation routes to the selected partner workspace and cannot access the other partner or Admin workspace.
- Confirm deactivating an organization suspends its active partner accounts; reactivation permits them to sign in and complete security setup.
- Confirm each invited partner has an individual account, that suspending one staff member does not change other accounts, and that last-sign-in details are visible only to the CEO.
- Exercise partner request/status, result, prescription, message, catalogue, and stock actions with test accounts; confirm each activity entry shows the correct staff identity and timestamp while omitting patient or clinical details.
- Test the theme switch on `/`, `/doctors`, `/partners`, and `/admin`, including sign-in and security gates; confirm the selected theme persists while navigating between portals on the same device.
- Confirm a non-owner admin cannot invite/remove/re-tier admins, edit permissions, transfer ownership, or manage partner organizations, even by calling an RPC directly.
- Confirm Admin → Team distinguishes pending invitations from accepted accounts and that online status expires after two minutes without an authenticated heartbeat.
- Confirm the owner display label can be changed without changing the owner preset or its immutable capabilities.
- Upload photos as a doctor, a partner user, and an admin. Doctor and admin photos must work; partner photo upload must not be exposed. A non-owner must not be able to read another user's private photo.
- As two separate doctor accounts, register the same patient card ID and confirm that each doctor sees only their own profile and timeline; neither doctor should be able to read the other's cases, results, prescriptions, or notes. Link older cases only after confirming the patient's identity; never auto-match by name.
- Send a test prescription message and verify realtime refresh plus one in-app notification for the intended recipient. Confirm no other role can read it.
- Test email and push with opt-in accounts, then disable each channel and confirm future queued delivery is cancelled.
- Review Resend delivery logs, Edge Function logs, database backups, MFA recovery, and account-recovery procedures before onboarding real users.

Real patient data should not be used for notification testing. Complete health-data compliance, privacy, clinical-governance, and operational review before using this platform for patient care.
