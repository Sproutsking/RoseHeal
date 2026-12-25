# Patient data boundaries and future sharing

## Phase A: doctor-owned records

- A RoseHeal card ID identifies a patient identity; it is not an access token.
- Each doctor has a separate profile for that identity and owns their cases, results, prescriptions, profile comments, patient reports, and attachments.
- Supplying an existing card ID links the doctor's own profile to the identity. It does not reveal or copy another doctor's profile or clinical records.
- RLS policies and database functions enforce the doctor/partner relationship. UI visibility and a card number are never authorization.
- Labs and pharmacies see only requests assigned to their organization. Patient profile reports use a separate private storage bucket and are shown only to the doctor who owns the profile; case and prescription files retain their existing sharing policies.
- Patient profile comments and reports are append-only and doctor-private. They are not included in lab/pharmacy workflows or shared through a RoseHeal card ID.
- Operational status notifications go to the accounts participating in the workflow. The current platform has no patient account or patient notification channel.

## Phase B: patient-authorized sharing

Cross-doctor sharing should wait for a patient-facing identity and consent workflow. Before enabling it, design and review:

1. Strong patient authentication and identity recovery.
2. Explicit, purpose-specific grants that identify the patient, recipient, record categories, and expiry.
3. Clear consent, revocation, and access-history views for patients.
4. Database-enforced authorization on every read, including attachment signing; never rely on a front-end filter.
5. Auditable emergency access, incident handling, retention, export, and deletion policies approved by clinical and privacy governance.

Do not treat card possession, a doctor’s assertion, or a shared URL as patient consent.

## Encryption and operational controls

The application relies on Supabase Auth, Postgres RLS, private object storage, and signed URLs. This is not application-level encryption, and RLS does not protect data from a privileged database operator or compromised service credentials. Confirm the selected Supabase project’s TLS, encryption-at-rest, backup, access logging, and retention controls with the provider and the organization’s compliance owner.

Do not add custom cryptography or store encryption keys in browser code. If field-level encryption is later required, first design key ownership, managed key storage, rotation, recovery, revocation, searchable-field limitations, and server-side authorization with a qualified security reviewer. Keep keys outside the database and app bundle.

This design note is not a substitute for a privacy impact assessment, clinical governance, Nigerian health-data compliance review, partner agreements, or incident-response planning. Do not onboard real patients until those controls and the production workflow are reviewed.
