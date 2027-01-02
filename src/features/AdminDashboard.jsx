import { useCallback, useEffect, useRef, useState } from "react";
import { AUTH } from "../data/config.js";
import { AuthIcon, Avatar, DonutChart, Icon, MetricArtwork, MiniBarChart, ThemeToggle, ToggleRow } from "../components/ui.jsx";
import AdminMfaGate from "./AdminMfaGate.jsx";
import { getProfileAvatarUrl, uploadProfileAvatar } from "../data/profile.js";
import { markAllNotificationsRead, saveNotificationPreference } from "../data/notifications.js";
import { rememberAuthReturnPath } from "../lib/authRedirect.js";
import { getAdminTeamStatus } from "../lib/adminTeam.js";
import { areAdminContextsEqual } from "../lib/adminContext.js";
import WorkspaceLinks from "../components/WorkspaceLinks.jsx";
import NotificationInbox from "../components/NotificationInbox.jsx";
import AdminSupportInbox from "./AdminSupportInbox.jsx";
import QrSignInModal from "../components/QrSignInModal.jsx";
import LinkedAccounts from "../components/LinkedAccounts.jsx";

const PRESETS = [
  { value: "manager", label: "Manager: optional credential review and audit activity" },
  { value: "reviewer", label: "Reviewer: optional credential review" },
  { value: "viewer", label: "Read-only: dashboard access" },
];
const ADMIN_NAV_ICONS = {
  overview: "chart",
  applications: "doc",
  team: "users",
  "partner-access": "swap",
  support: "chat",
  requests: "list",
  "doctor-operations": "wallet",
  profile: "user",
  settings: "shield",
};
const PRESET_RANK = { owner: 4, manager: 3, reviewer: 2, viewer: 1 };
const TIER_CAPABILITIES = [
  { value: "view_dashboard", label: "View dashboard", editable: false },
  { value: "review_doctors", label: "Review optional doctor credentials", editable: true },
  { value: "view_activity", label: "View administrator audit activity", editable: true },
  { value: "manage_support", label: "Read and reply to partner support conversations", editable: true },
  { value: "manage_partner_access", label: "Invite and manage laboratory and pharmacy accounts", editable: true },
  { value: "manage_doctor_operations", label: "Manage doctor earnings, withdrawals, and broadcasts", editable: true },
  { value: "manage_workflows", label: "View and coordinate lab/pharmacy requests", editable: true },
  { value: "manage_team", label: "Manage administrator team (CEO only)", editable: false },
  { value: "manage_tiers", label: "Manage permissions and ownership (CEO only)", editable: false },
];

function getAdminOperationError(error, fallback) {
  const details = [error?.message, error?.details, error?.hint].filter(Boolean).join(" ");
  if (/failed to fetch|networkerror|load failed/i.test([error?.name, details].filter(Boolean).join(" "))) {
    return "Connection to RoseHeal services was interrupted. Check your connection and retry; previously loaded data remains visible.";
  }
  if (error?.code === "PGRST202" && details.includes("admin_list_partner_sites")) {
    return "Partner Access is unavailable because the Supabase platform-controls migration is missing or the API schema cache is stale. Apply supabase/migrations/20261130000000_roseheal_platform_controls.sql to the intended project, reload the PostgREST schema cache, then refresh this dashboard.";
  }
  if (error?.code === "PGRST202" && details.includes("admin_record_presence")) {
    return "Live team presence is unavailable. Apply supabase/migrations/20261213000000_admin_team_presence.sql to the intended Supabase project, reload the PostgREST schema cache, then refresh this dashboard.";
  }
  if (/bucket.*not found|not found.*bucket/i.test(details)) {
    return "Profile photo storage is not configured. Apply supabase/migrations/20261130000000_roseheal_platform_controls.sql to the intended project, then try the upload again.";
  }
  return error?.message || fallback;
}

async function getEdgeFunctionError(error, functionName, fallback) {
  if (error?.context instanceof Response) {
    try {
      const body = await error.context.clone().json();
      if (typeof body?.error === "string") return body.error;
    } catch {
      // Fall back to the SDK error when the response is not JSON.
    }
  }
  if (error?.name === "FunctionsFetchError") {
    return `Could not reach the ${functionName} Edge Function. Confirm it is deployed to this Supabase project and that its APP_URL secret matches this app's origin.`;
  }
  return error?.message || fallback;
}

function AdminTeamMemberRow({ member, canManageMember, busy, assignableTiers, onAssign, onRemove }) {
  const status = getAdminTeamStatus(member);
  const [avatarFailed, setAvatarFailed] = useState(false);
  useEffect(() => setAvatarFailed(false), [member.avatar_url]);
  return <div className="admin-team-row">
    <div className="admin-avatar">{member.avatar_url && !avatarFailed ? <img src={member.avatar_url} alt="" onError={() => setAvatarFailed(true)} /> : (member.display_name || member.email)?.slice(0, 1).toUpperCase()}</div>
    <div className="admin-team-person">
      <b>{member.display_name || member.email}</b>
      <small>{member.email}{member.mfa_verified ? " · Authenticator enrolled" : ""} · Added {new Date(member.created_at).toLocaleDateString()}</small>
      <small>{status.detail}</small>
    </div>
    <span className={`admin-team-status status-${status.state}`} title={status.detail}><i />{status.label}</span>
    {canManageMember ? <select className="in admin-tier-select" aria-label={`Tier for ${member.email}`} disabled={busy} value={member.tier_id} onChange={(event) => onAssign(member, event.target.value)}>{assignableTiers.map((tier) => <option key={tier.id} value={tier.id}>{tier.name}</option>)}</select> : <span className={`tier-chip tier-${member.preset}`}>{member.tier_name}</span>}
    {canManageMember && <button className="admin-remove" disabled={busy} onClick={() => onRemove(member)}>Remove</button>}
  </div>;
}

function AdminSignIn({ client, error, theme, setTheme }) {
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [codeSent, setCodeSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [localError, setLocalError] = useState("");
  const [qrSignInOpen, setQrSignInOpen] = useState(false);

  const sendCode = async (event) => {
    event.preventDefault();
    setBusy(true);
    setLocalError("");
    try {
      rememberAuthReturnPath("/admin");
      const { error: sendError } = await client.auth.signInWithOtp({
        email: email.trim(),
        options: {
          shouldCreateUser: false,
          emailRedirectTo: `${window.location.origin}/admin`,
        },
      });
      if (sendError) throw sendError;
      setCodeSent(true);
    } catch (caught) {
      setLocalError(caught.message || "Could not send the sign-in code.");
    } finally {
      setBusy(false);
    }
  };

  const verifyCode = async (event) => {
    event.preventDefault();
    setBusy(true);
    setLocalError("");
    try {
      const { error: verifyError } = await client.auth.verifyOtp({
        email: email.trim(),
        token: code.trim(),
        type: "email",
      });
      if (verifyError) throw verifyError;
    } catch (caught) {
      setLocalError(caught.message || "Could not verify the sign-in code.");
    } finally {
      setBusy(false);
    }
  };

  const signInWithProvider = async (provider) => {
    setBusy(true);
    setLocalError("");
    const providerId = provider === "Microsoft" ? "azure" : provider.toLowerCase();
    try {
      rememberAuthReturnPath("/admin");
      const { error: authError } = await client.auth.signInWithOAuth({
        provider: providerId,
        options: { redirectTo: `${window.location.origin}/admin` },
      });
      if (authError) throw authError;
    } catch (caught) {
      setLocalError(caught.message || "Could not start administrator sign in.");
      setBusy(false);
    }
  };

  return (
    <div className="entry admin-entry">
      <div className="wrap">
        <header className="bar"><div className="brand"><span className="mark" />RoseHeal</div><ThemeToggle theme={theme} setTheme={setTheme} /></header>
        <div className="solo"><section className="gate">
          <span className="pill lg">Restricted access</span>
          <h2 className="serif">Administrator sign in</h2>
          <p className="note">This area is available only to invited administrators. Signing in does not grant administrator access.</p>
          <button type="button" className="qr-signin-entry" disabled={busy} onClick={() => setQrSignInOpen(true)}>
            <span className="qr-signin-entry-icon"><Icon n="scan" s={19} /></span>
            <span><b>Sign in with QR code</b><small>Approve from your authenticator-protected phone</small></span>
            <span className="qr-signin-entry-arrow" aria-hidden="true">→</span>
          </button>
          {!codeSent ? (
            <form className="auth-password" onSubmit={sendCode}>
              <label className="field"><span className="lbl">Administrator email</span><input className="in" type="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)} /></label>
              <button className="btn wide" type="submit" disabled={busy || !email.trim()}>{busy ? "Sending…" : "Email me a sign-in code"}</button>
            </form>
          ) : (
            <form className="auth-password" onSubmit={verifyCode}>
              <label className="field"><span className="lbl">Email one-time code</span><input className="in" inputMode="numeric" autoComplete="one-time-code" required value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))} /></label>
              <button className="btn wide" disabled={busy || code.length !== 6}>{busy ? "Verifying…" : "Verify and continue"}</button>
              <button type="button" className="lnk" disabled={busy} onClick={() => { setCodeSent(false); setCode(""); }}>Use a different email</button>
            </form>
          )}
          <div className="auth" style={{ marginTop: 16 }}>
            {AUTH.map((provider) => <button key={provider} disabled={busy} onClick={() => signInWithProvider(provider)}><AuthIcon provider={provider} />Continue with {provider}</button>)}
          </div>
          {(localError || error) && <p role="alert" className="st warn">{localError || error}</p>}
        </section></div>
      </div>
      {qrSignInOpen && <QrSignInModal client={client} role="admin" onClose={() => setQrSignInOpen(false)} />}
    </div>
  );
}

function WorkflowInspector({ detail, onClose, applications, team, workflowRecords, onOpenSupport }) {
  if (!detail) return null;
  const kind = detail.kind;
  const cases = workflowRecords?.cases || [];
  const labRequests = workflowRecords?.lab_requests || [];
  const prescriptions = workflowRecords?.prescriptions || [];
  const doctorAccounts = workflowRecords?.doctor_accounts || [];
  const partnerAccounts = workflowRecords?.partner_accounts || [];
  const records = kind === "pending" ? applications
    : kind === "verified" ? doctorAccounts.filter((item) => item.verification_status === "active")
    : kind === "suspended" ? doctorAccounts.filter((item) => item.verification_status === "suspended")
    : kind === "partners" ? partnerAccounts
    : kind === "team" ? team
    : kind === "cases" ? cases
    : kind === "lab" ? labRequests
    : kind === "prescriptions" ? prescriptions
    : [];
  const title = kind === "pending" ? "Optional credential review"
    : kind === "verified" ? "Active doctors"
    : kind === "suspended" ? "Suspended accounts"
    : kind === "partners" ? "Active partner sites"
    : kind === "team" ? "Administrator team"
    : kind === "cases" ? "Patient pathways"
    : kind === "lab" ? "Lab request timeline"
    : "Prescription timeline";
  const statusFor = (record) => kind === "lab" ? record.status
    : kind === "prescriptions" ? record.status
    : kind === "cases" ? record.status
    : record.verification_status || (record.active ? "Active" : "Inactive");
  return (
    <div className="admin-inspector" role="dialog" aria-modal="true" aria-label={title}>
      <button type="button" className="admin-inspector-backdrop" onClick={onClose} aria-label="Close details" />
      <section className="admin-inspector-panel">
        <header className="admin-inspector-header">
          <div><span className="admin-eyebrow">ROSEHEAL WORKFLOW</span><h2>{title}</h2><p>{records.length} {records.length === 1 ? "record" : "records"} in this view</p></div>
          <button type="button" className="admin-inspector-close" onClick={onClose} aria-label="Close details"><Icon n="x" s={20} /></button>
        </header>
        <div className="admin-inspector-body">
          {records.length === 0 ? <div className="admin-empty"><strong>No records in this state</strong><span>Current platform activity will appear here.</span></div> : records.map((record, index) => (
            <article className="admin-inspector-record" key={record.id || record.user_id || record.name || index}>
              <div className="admin-inspector-record-head">
                <div>
                  <span className="admin-eyebrow">{kind === "lab" ? record.request_code || "LAB REQUEST" : kind === "prescriptions" ? "PRESCRIPTION" : kind === "cases" ? "PATIENT PATHWAY" : "ACCOUNT"}</span>
                  <b>{record.patient_name || record.display_name || record.name || record.email || record.drug || "RoseHeal record"}</b>
                </div>
                <span className={`tier-chip ${String(statusFor(record)).toLowerCase().includes("suspend") ? "tier-viewer" : "tier-reviewer"}`}>{statusFor(record) || "Recorded"}</span>
              </div>
              {kind === "lab" && <><p className="admin-inspector-tests">{(record.tests || []).join(", ") || "Tests not listed"}</p><ol className="admin-timeline"><li className="complete"><b>Request received</b><small>{record.created_at ? new Date(record.created_at).toLocaleString() : "Time unavailable"}</small></li><li className={record.status === "verified" || record.status === "processing" || record.status === "ready" ? "complete" : "active"}><b>Lab verification</b><small>Request code and patient identity check</small></li><li className={record.status === "processing" || record.status === "ready" ? "complete" : ""}><b>Processing</b><small>Laboratory analysis in progress</small></li><li className={record.status === "ready" ? "complete" : ""}><b>Results released</b><small>Available to the referring doctor</small></li></ol></>}
              {kind === "prescriptions" && <><div className="admin-inspector-medicine-list">{(record.items || []).map((item, itemIndex) => <div key={itemIndex}><span>{String(itemIndex + 1).padStart(2, "0")}</span><div><b>{item.drug}</b><small>{item.instructions}</small></div></div>)}</div><ol className="admin-timeline"><li className="complete"><b>Prescription sent</b><small>{record.created_at ? new Date(record.created_at).toLocaleString() : "Time unavailable"}</small></li><li className={record.status !== "sent" ? "complete" : "active"}><b>Pharmacy review</b><small>{record.status === "substitute" ? "Alternative proposed" : "Partner response"}</small></li><li className={record.status === "dispensed" ? "complete" : ""}><b>Dispensed</b><small>Patient spend and earning workflow</small></li></ol></>}
              {kind === "cases" && <><p className="admin-inspector-tests">{record.clinical_notes || "No clinical notes recorded"}</p><ol className="admin-timeline"><li className="complete"><b>Pathway created</b><small>{record.created_at ? new Date(record.created_at).toLocaleString() : "Time unavailable"}</small></li><li className={record.status ? "complete" : "active"}><b>{record.status || "In progress"}</b><small>Current patient care state</small></li></ol></>}
              {(kind === "pending" || kind === "verified" || kind === "suspended" || kind === "partners" || kind === "team") && <div className="admin-inspector-account-meta"><span>{record.email || record.contact_email || record.organization_name || record.role || "RoseHeal account"}</span>{record.created_at && <small>Created {new Date(record.created_at).toLocaleString()}</small>}</div>}
              <button type="button" className="admin-inspector-contact" onClick={() => onOpenSupport(record)}><Icon n="chat" s={17} />Contact support / subject</button>
            </article>
          ))}
        </div>
      </section>
    </div>
  );
}

function Metric({ label, value, detail, tone, loading, onClick }) {
  return <button type="button" className={`admin-metric ${tone || ""}`} aria-busy={loading && value == null} onClick={onClick}>
    <MetricArtwork />
    <span>{label}</span>
    <strong>{value ?? (loading ? "Loading" : "0")}</strong>
    <small>{detail}</small>
  </button>;
}

function TierEditor({ tier, busy, onSave }) {
  const [name, setName] = useState(tier.name);
  const [preset, setPreset] = useState(tier.preset);
  const [capabilities, setCapabilities] = useState(tier.capabilities || []);

  useEffect(() => {
    setName(tier.name);
    setPreset(tier.preset);
    setCapabilities(tier.capabilities || []);
  }, [tier.id, tier.name, tier.preset, tier.capabilities]);

  const toggleCapability = (capability) => {
    setCapabilities((current) => current.includes(capability)
      ? current.filter((value) => value !== capability)
      : [...current, capability]);
  };

  return (
    <form className={`admin-tier-editor${tier.preset === "owner" ? " admin-owner-tier-editor" : ""}`} onSubmit={(event) => {
      event.preventDefault();
      onSave(tier, { name: name.trim(), preset, capabilities });
    }}>
      <div className="admin-tier-fields">
        <label className="field"><span className="lbl">Position name</span><input className="in" required minLength={2} maxLength={60} value={name} onChange={(event) => setName(event.target.value)} /></label>
        {tier.preset === "owner"
          ? <div className="field"><span className="lbl">CEO authority</span><p className="admin-muted">All platform capabilities are active for the CEO. This protected role cannot be edited.</p></div>
          : <label className="field"><span className="lbl">Rank</span><select className="in" value={preset} onChange={(event) => setPreset(event.target.value)}>{PRESETS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label>}
      </div>
      <fieldset className="admin-capabilities">
        <legend>Capabilities</legend>
        {TIER_CAPABILITIES.map((item) => <ToggleRow
          key={item.value}
          className="admin-capability"
          compact
          checked={tier.preset === "owner" || capabilities.includes(item.value)}
          disabled={tier.preset === "owner" || !item.editable}
          stateLabel={["manage_team", "manage_tiers"].includes(item.value)
            ? tier.preset === "owner" ? "Active for CEO" : "CEO only"
            : undefined}
          onChange={() => toggleCapability(item.value)}
          label={item.label}
        />)}
      </fieldset>
      <button className="btn line sm" type="submit" disabled={busy || name.trim().length < 2}>{busy ? "Saving…" : "Save position"}</button>
    </form>
  );
}

function PartnerSiteEditor({ site, busy, onSave }) {
  const [name, setName] = useState(site.name);
  const [active, setActive] = useState(site.active);
  useEffect(() => {
    setName(site.name);
    setActive(site.active);
  }, [site.id, site.name, site.active]);
  return <form className="admin-partner-row" onSubmit={(event) => {
    event.preventDefault();
    onSave(site, { name: name.trim(), active });
  }}>
    <div><b>{site.role === "lab" ? "Laboratory" : "Pharmacy"}</b><small>{site.slug}</small></div>
    <label className="admin-partner-name"><span className="sr-only">Partner display name</span><input className="in" value={name} maxLength={100} minLength={2} required onChange={(event) => setName(event.target.value)} /></label>
    <ToggleRow className="admin-partner-toggle" checked={active} onChange={setActive} label="Organization access" stateLabel={active ? "Active" : "Inactive"} />
    <button className="btn line sm" type="submit" disabled={busy || name.trim().length < 2}>{busy ? "Saving…" : "Save"}</button>
  </form>;
}

function PartnerStaffEditor({ member, busy, onSave, onRemove }) {
  const [name, setName] = useState(member.display_name || "");
  const [status, setStatus] = useState(member.verification_status);
  useEffect(() => {
    setName(member.display_name || "");
    setStatus(member.verification_status);
  }, [member.user_id, member.display_name, member.verification_status]);
  return <form className="admin-partner-staff-row" onSubmit={(event) => {
    event.preventDefault();
    onSave(member, { display_name: name.trim(), verification_status: status });
  }}>
    <div className="admin-partner-staff-identity">
      <span className="admin-avatar">{(member.display_name || member.email || "?").slice(0, 1).toUpperCase()}</span>
      <div><b>{member.display_name || "Partner staff"}</b><small>{member.email} · {member.organization_name}</small><small>Last sign in: {member.last_sign_in_at ? new Date(member.last_sign_in_at).toLocaleString() : "Not signed in yet"}</small></div>
    </div>
    <label className="field"><span className="lbl">Display name</span><input className="in" value={name} maxLength={100} minLength={1} required onChange={(event) => setName(event.target.value)} /></label>
    <label className="field"><span className="lbl">Account access</span><select className="in" value={status} onChange={(event) => setStatus(event.target.value)}><option value="active">Active</option><option value="pending" disabled>Pending activation</option><option value="suspended">Suspended</option></select></label>
    <div className="admin-partner-staff-actions"><button className="btn line sm" type="submit" disabled={busy || !name.trim() || status === "pending"}>{busy ? "Saving…" : "Save staff account"}</button><button className="admin-remove" type="button" disabled={busy} onClick={() => onRemove(member)}>Remove access</button></div>
  </form>;
}

function DoctorAccountEditor({ member, busy, onSave, onRemove }) {
  const [status, setStatus] = useState(member.verification_status);
  useEffect(() => setStatus(member.verification_status), [member.user_id, member.verification_status]);
  return <article className="admin-doctor-account">
    <div><b>{member.display_name || "Doctor"}</b><small>{member.email} · {member.provider}</small><small>Last sign in: {member.last_sign_in_at ? new Date(member.last_sign_in_at).toLocaleString() : "Not signed in yet"}</small></div>
    <label className="field"><span className="lbl">Account access</span><select className="in" value={status} onChange={(event) => setStatus(event.target.value)}><option value="active">Active</option><option value="suspended">Suspended</option></select></label>
    <button className="btn line sm" disabled={busy} onClick={() => onSave(member, status)}>{busy ? "Saving…" : "Save access"}</button>
    <button className="admin-remove" disabled={busy} onClick={() => onRemove(member)}>Remove access</button>
  </article>;
}

const PARTNER_EVENT_LABELS = {
  lab_result_added: "Added diagnostic result",
  message_sent: "Sent care-team message",
  catalogue_item_added: "Added test to catalogue",
  catalogue_item_updated: "Updated test catalogue",
  catalogue_item_removed: "Removed test from catalogue",
  stock_item_added: "Added pharmacy stock item",
  stock_item_updated: "Updated pharmacy stock",
  stock_item_removed: "Removed pharmacy stock item",
};

function partnerEventLabel(eventType) {
  if (PARTNER_EVENT_LABELS[eventType]) return PARTNER_EVENT_LABELS[eventType];
  if (eventType.startsWith("lab_request_")) return `Updated diagnostic request · ${eventType.slice("lab_request_".length)}`;
  if (eventType.startsWith("prescription_")) return `Updated prescription · ${eventType.slice("prescription_".length)}`;
  return "Partner workspace activity";
}

const ACTIVITY_LABELS = {
  tier_created: "Created an administrator tier",
  tier_updated: "Updated an administrator tier",
  team_member_added: "Added an administrator",
  team_tier_changed: "Changed an administrator tier",
  team_member_removed: "Removed administrator access",
  doctor_approved: "Recorded doctor credential review",
  ownership_transferred: "Transferred platform ownership",
  partner_site_updated: "Updated partner access",
  partner_user_invited: "Invited a partner user",
  partner_user_updated: "Updated partner staff access",
  doctor_withdrawal_policy_updated: "Changed doctor withdrawal verification",
  support_reply_sent: "Replied to a partner support conversation",
  workflow_request_deleted: "Deleted a terminal workflow request",
};

async function getFunctionErrorMessage(error, fallback) {
  const response = error?.context;
  if (response && typeof response.clone === "function") {
    try {
      const body = await response.clone().json();
      if (typeof body?.error === "string") return body.error;
    } catch {
      return error?.message || fallback;
    }
  }
  return error?.message || fallback;
}

export default function AdminDashboard({ client, user, context: initialContext, error, theme, setTheme, onSignOut }) {
  const [context, setContext] = useState(initialContext);
  const authorized = Boolean(context?.can_view_dashboard);
  const [tab, setTab] = useState("overview");
  const [navigationOpen, setNavigationOpen] = useState(false);
  const [summary, setSummary] = useState(null);
  const [applications, setApplications] = useState([]);
  const [activity, setActivity] = useState([]);
  const [team, setTeam] = useState([]);
  const [presenceError, setPresenceError] = useState("");
  const [presenceRetry, setPresenceRetry] = useState(0);
  const [tiers, setTiers] = useState([]);
  const [partnerSites, setPartnerSites] = useState([]);
  const [partnerUsers, setPartnerUsers] = useState([]);
  const [unprovisionedAccounts, setUnprovisionedAccounts] = useState([]);
  const [clinicalAccounts, setClinicalAccounts] = useState([]);
  const [partnerActivity, setPartnerActivity] = useState([]);
  const [partnerAccessRequests, setPartnerAccessRequests] = useState([]);
  const [partnerSection, setPartnerSection] = useState("staff");
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState("");
  const [loadError, setLoadError] = useState("");
  const [notice, setNotice] = useState("");
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteTier, setInviteTier] = useState("");
  const [tierName, setTierName] = useState("");
  const [tierPreset, setTierPreset] = useState("reviewer");
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [compact, setCompact] = useState(false);
  const [showMedicinePrices, setShowMedicinePrices] = useState(() => localStorage.getItem("roseheal.showMedicinePrices") !== "false");
  const [workflowRecords, setWorkflowRecords] = useState(null);
  const [requestType, setRequestType] = useState("pharmacy");
  const [workflowBusy, setWorkflowBusy] = useState(false);
  const [supportFilter, setSupportFilter] = useState("");
  const [overviewDetail, setOverviewDetail] = useState(null);
  const [adminProfile, setAdminProfile] = useState({ display_name: "", avatar_path: "" });
  const [adminAvatarUrl, setAdminAvatarUrl] = useState("");
  const adminDisplayName = adminProfile.display_name || user?.user_metadata?.full_name || user?.user_metadata?.name || "Administrator";
  const [profileSaving, setProfileSaving] = useState(false);
  const [profilePhotoBusy, setProfilePhotoBusy] = useState(false);
  const [notifications, setNotifications] = useState([]);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [notificationsLoading, setNotificationsLoading] = useState(false);
  const notificationsOpenRef = useRef(false);
  const [notificationError, setNotificationError] = useState("");
  const [notificationPreferences, setNotificationPreferences] = useState({ email_enabled: false, push_enabled: false });
  const [notificationBusy, setNotificationBusy] = useState(false);
  const [doctorOperations, setDoctorOperations] = useState(null);
  const [doctorOperationsLoading, setDoctorOperationsLoading] = useState(false);
  const [doctorBusy, setDoctorBusy] = useState("");
  const [requireMcdnApprovalForWithdrawal, setRequireMcdnApprovalForWithdrawal] = useState(true);
  const [settlementDate, setSettlementDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [doctorSettings, setDoctorSettings] = useState({
    lab_percentage: 5,
    pharmacy_percentage: 5,
    minimum_reserve_usd: 1,
    usd_ngn_rate: 1600,
    payout_safety_buffer_ngn: 0,
  });
  const [broadcastSubject, setBroadcastSubject] = useState("");
  const [broadcastBody, setBroadcastBody] = useState("");
  const [paystackBalance, setPaystackBalance] = useState(null);
  const [paystackBalanceError, setPaystackBalanceError] = useState("");
  const doctorLiabilities = Number(doctorOperations?.treasury?.doctor_liabilities_ngn || 0);
  const paystackAvailable = Number(paystackBalance?.available_ngn || 0);
  const payoutSafetyBuffer = Number(doctorOperations?.treasury?.payout_safety_buffer_ngn || 0);
  const treasuryGap = paystackAvailable - doctorLiabilities - payoutSafetyBuffer;
  const [partnerEmail, setPartnerEmail] = useState("");
  const [partnerName, setPartnerName] = useState("");
  const [partnerInviteError, setPartnerInviteError] = useState("");
  const [partnerInviteNotice, setPartnerInviteNotice] = useState("");
  const [partnerRole, setPartnerRole] = useState("lab");
  const [existingAccountId, setExistingAccountId] = useState("");
  const [existingAccountRole, setExistingAccountRole] = useState("lab");
  const [existingAccountName, setExistingAccountName] = useState("");
  const [transferTarget, setTransferTarget] = useState("");
  const [previousOwnerTier, setPreviousOwnerTier] = useState("");
  const assignableTiers = tiers.filter((tier) => tier.preset !== "owner"
    && (context?.preset === "owner" || PRESET_RANK[tier.preset] < PRESET_RANK[context?.preset]));

  useEffect(() => {
    setContext(initialContext);
  }, [initialContext]);

  useEffect(() => {
    if (!navigationOpen) return undefined;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const closeOnEscape = (event) => {
      if (event.key === "Escape") setNavigationOpen(false);
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [navigationOpen]);

  useEffect(() => {
    try {
      const savedDensity = window.localStorage.getItem("carelink.admin.compact");
      setCompact(savedDensity === "true");
    } catch (caught) {
      setLoadError(caught.message || "Could not load administrator preferences.");
    }
  }, []);

  const updatePreference = (key, value) => {
    try {
      window.localStorage.setItem(key, value);
      if (key === "carelink.admin.theme") setTheme(value);
      if (key === "carelink.admin.compact") setCompact(value === "true");
      setNotice("Administrator preferences saved on this device.");
    } catch (caught) {
      setLoadError(caught.message || "Could not save this preference.");
    }
  };

  useEffect(() => {
    if (!authorized) return;
    let active = true;
    client.from("admin_profiles").select("display_name, avatar_path").eq("user_id", user.id).maybeSingle()
      .then(async ({ data, error: profileError }) => {
        if (profileError) throw profileError;
        if (!data) {
          const { data: created, error: createError } = await client.from("admin_profiles")
            .upsert({ user_id: user.id }, { onConflict: "user_id" })
            .select("display_name, avatar_path").single();
          if (createError) throw createError;
          data = created;
        }
        if (active) setAdminProfile(data);
      }).catch((caught) => {
        if (active) setLoadError(caught.message || "Could not load your administrator profile.");
      });
    return () => { active = false; };
  }, [authorized, client, user]);

  useEffect(() => {
    let active = true;
    getProfileAvatarUrl(client, adminProfile.avatar_path).then((url) => {
      if (active) setAdminAvatarUrl(url);
    }).catch((caught) => {
      if (active) setLoadError(caught.message || "Could not load the administrator photo.");
    });
    return () => { active = false; };
  }, [adminProfile.avatar_path, client]);

  const loadNotifications = useCallback(async () => {
    setNotificationsLoading(true);
    try {
      const { data, error: notificationLoadError } = await client.from("user_notifications")
        .select("id, title, body, href, created_at, read_at")
        .order("created_at", { ascending: false }).limit(20);
      if (notificationLoadError) throw notificationLoadError;
      let nextNotifications = data || [];
      if (notificationsOpenRef.current && nextNotifications.some((item) => !item.read_at)) {
        const readAt = new Date().toISOString();
        await markAllNotificationsRead(client, user.id, readAt);
        nextNotifications = nextNotifications.map((item) => item.read_at ? item : { ...item, read_at: readAt });
      }
      setNotificationError("");
      setNotifications(nextNotifications);
    } catch (caught) {
      setNotificationError(caught.message || "Could not load notifications.");
    } finally {
      setNotificationsLoading(false);
    }
  }, [client, user?.id]);

  useEffect(() => {
    if (!authorized || !user?.id) return undefined;
    loadNotifications();
    const channel = client.channel(`admin-notifications:${user.id}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "user_notifications", filter: `user_id=eq.${user.id}` }, loadNotifications)
      .subscribe((status) => {
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          setNotificationError("Live notifications are unavailable. Refresh to check for updates.");
        }
      });
    return () => { client.removeChannel(channel); };
  }, [authorized, client, loadNotifications, user?.id]);

  useEffect(() => {
    if (!authorized) return;
    client.from("notification_preferences").select("email_enabled, push_enabled").eq("user_id", user.id).maybeSingle()
      .then(({ data, error: preferenceError }) => {
        if (preferenceError) throw preferenceError;
        if (data) setNotificationPreferences(data);
      }).catch((caught) => setLoadError(caught.message || "Could not load notification preferences."));
  }, [authorized, client, user?.id]);

  const markNotificationRead = async (item) => {
    if (item.read_at) return true;
    const readAt = new Date().toISOString();
    const { error: readError } = await client.from("user_notifications").update({ read_at: readAt }).eq("id", item.id);
    if (readError) {
      setNotificationError(readError.message);
      return false;
    }
    setNotifications((current) => current.map((notification) => notification.id === item.id ? { ...notification, read_at: readAt } : notification));
    return true;
  };
  const openNotifications = async () => {
    if (!authorized || !user?.id) return;
    notificationsOpenRef.current = true;
    setNotificationsOpen(true);
    setProfileMenuOpen(false);
    try {
      const readAt = new Date().toISOString();
      await markAllNotificationsRead(client, user.id, readAt);
      setNotifications((current) => current.map((item) => item.read_at ? item : { ...item, read_at: readAt }));
      setNotificationError("");
    } catch (caught) {
      setNotificationError(caught.message || "Could not mark notifications as read.");
    }
  };
  const closeNotifications = () => {
    notificationsOpenRef.current = false;
    setNotificationsOpen(false);
  };

  const updateNotificationPreference = async (channel, enabled) => {
    setNotificationBusy(true);
    setNotificationError("");
    try {
      const next = await saveNotificationPreference(client, user.id, channel, enabled, notificationPreferences);
      setNotificationPreferences(next);
    } catch (caught) {
      setNotificationError(caught.message || "Could not update notification preferences.");
    } finally {
      setNotificationBusy(false);
    }
  };

  const verifyCurrentAccess = useCallback(async () => {
    if (!user) return;
    try {
      const { data: currentContext, error: contextError } = await client.rpc("admin_get_context");
      if (contextError) {
        setLoadError("");
        return;
      }
      if (currentContext?.mfa_required) {
        setContext((current) => areAdminContextsEqual(current, currentContext) ? current : currentContext);
        setApplications([]);
        setTeam([]);
        setTiers([]);
        return;
      }
      if (!currentContext?.can_view_dashboard) {
        setContext(null);
        setApplications([]);
        setTeam([]);
        setTiers([]);
        await onSignOut();
        return;
      }
      setContext((current) => areAdminContextsEqual(current, currentContext) ? current : currentContext);
    } catch (caught) {
      setLoadError("");
    }
  }, [client, onSignOut, user]);

  useEffect(() => {
    if (!authorized) return undefined;
    const timer = window.setInterval(verifyCurrentAccess, 30000);
    window.addEventListener("focus", verifyCurrentAccess);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", verifyCurrentAccess);
    };
  }, [authorized, verifyCurrentAccess]);

  const loadData = useCallback(async () => {
    if (!authorized) return;
    const requestController = new AbortController();
    const requestTimeout = window.setTimeout(
      () => requestController.abort(new Error("Dashboard refresh timed out. Check your connection and try again.")),
      45000,
    );
    setLoading(true);
    setLoadError("");
    try {
      const { data: summaryData, error: summaryError } = await client.rpc("admin_dashboard_summary")
        .abortSignal(requestController.signal);
      if (summaryError) throw summaryError;
      if (!summaryData || typeof summaryData !== "object") {
        throw new Error("The dashboard summary returned no data. Refresh the dashboard or contact support.");
      }
      setSummary(summaryData);

      const tasks = [
        context.can_view_activity
          ? client.rpc("admin_recent_activity").abortSignal(requestController.signal)
          : Promise.resolve({ data: [], error: null }),
        context.can_review_doctors
          ? client.from("profiles").select("id, display_name, contact_email, license_number, created_at").eq("role", "doctor").eq("verification_status", "pending").order("created_at", { ascending: true }).abortSignal(requestController.signal)
          : Promise.resolve({ data: [], error: null }),
        context.can_manage_team
          ? client.rpc("admin_list_team").abortSignal(requestController.signal)
          : Promise.resolve({ data: [], error: null }),
        context.can_manage_team
          ? client.rpc("admin_list_tiers").abortSignal(requestController.signal)
          : Promise.resolve({ data: [], error: null }),
        context.can_manage_partner_access
          ? client.rpc("admin_list_partner_sites").abortSignal(requestController.signal)
          : Promise.resolve({ data: [], error: null }),
        context.can_manage_partner_access
          ? client.rpc("admin_list_partner_users").abortSignal(requestController.signal)
          : Promise.resolve({ data: [], error: null }),
        context.can_manage_partner_access
          ? client.rpc("admin_partner_activity", { p_limit: 50 }).abortSignal(requestController.signal)
          : Promise.resolve({ data: [], error: null }),
        context.can_manage_partner_access
          ? client.rpc("admin_list_unprovisioned_accounts").abortSignal(requestController.signal)
          : Promise.resolve({ data: [], error: null }),
        context.can_manage_partner_access
          ? client.rpc("admin_list_partner_access_requests").abortSignal(requestController.signal)
          : Promise.resolve({ data: [], error: null }),
        context.can_manage_team
          ? client.rpc("admin_list_clinical_accounts").abortSignal(requestController.signal)
          : Promise.resolve({ data: [], error: null }),
        context.can_view_dashboard
          ? client.rpc("admin_workflow_inspector").abortSignal(requestController.signal)
          : Promise.resolve({ data: null, error: null }),
      ];
      const [activityResult, applicationsResult, teamResult, tiersResult, partnerSitesResult, partnerUsersResult, partnerActivityResult, unprovisionedResult, accessRequestsResult, clinicalResult, workflowResult] = await Promise.all(tasks);
      const errorResult = [activityResult, applicationsResult, teamResult, tiersResult, partnerSitesResult, partnerUsersResult, partnerActivityResult, unprovisionedResult, accessRequestsResult, clinicalResult].find((result) => result.error);
      if (errorResult) throw errorResult.error;
      setActivity(activityResult.data || []);
      setApplications(applicationsResult.data || []);
      const teamMembers = teamResult.data || [];
      setTeam(teamMembers.map((member) => ({ ...member, avatar_url: "" })));
      Promise.all(teamMembers.map(async (member) => ({
        userId: member.user_id,
        avatarUrl: await getProfileAvatarUrl(client, member.avatar_path),
      }))).then((avatars) => {
        const avatarUrls = new Map(avatars.map(({ userId, avatarUrl }) => [userId, avatarUrl]));
        setTeam((current) => current.map((member) => ({
          ...member,
          avatar_url: avatarUrls.get(member.user_id) || "",
        })));
      }).catch((caught) => {
        setLoadError(caught.message || "Could not load administrator profile photos.");
      });
      setTiers(tiersResult.data || []);
      setPartnerSites(partnerSitesResult.data || []);
      setPartnerUsers(partnerUsersResult.data || []);
      setPartnerActivity(partnerActivityResult.data || []);
      setUnprovisionedAccounts(unprovisionedResult.data || []);
      setPartnerAccessRequests(accessRequestsResult.data || []);
      setClinicalAccounts(clinicalResult.data || []);
      setWorkflowRecords(workflowResult.data || null);
      const availableTiers = (tiersResult.data || []).filter((tier) => context.preset === "owner"
        || PRESET_RANK[tier.preset] < PRESET_RANK[context.preset]);
      setInviteTier((current) => availableTiers.some((tier) => tier.id === current)
        ? current
        : availableTiers[0]?.id || "");
    } catch (caught) {
      const details = [caught?.message, caught?.details, caught?.hint].filter(Boolean).join(" ");
      if (/failed to fetch|networkerror|load failed|dashboard refresh timed out/i.test(details)) {
        setLoadError("");
      } else {
        setLoadError(getAdminOperationError(caught, "Could not load administrator dashboard data."));
      }
    } finally {
      window.clearTimeout(requestTimeout);
      setLoading(false);
    }
  }, [authorized, client, context]);

  const acceptVerifiedContext = (verifiedContext) => {
    setContext(verifiedContext);
    setLoadError("");
  };

  const deleteWorkflowRequest = async (kind, requestId) => {
    if (!context.can_delete_workflows || !window.confirm("Delete this cancelled or declined request? This cannot be undone.")) return;
    setWorkflowBusy(true);
    setLoadError("");
    try {
      const { error: deleteError } = await client.rpc("admin_delete_workflow_request", {
        p_kind: kind,
        p_request_id: requestId,
      });
      if (deleteError) throw deleteError;
      setNotice("Request deleted and recorded in the administrator audit trail.");
      await loadData();
    } catch (caught) {
      setLoadError(caught.message || "The request could not be deleted.");
    } finally {
      setWorkflowBusy(false);
    }
  };

  const deleteCancelledPharmacyRequests = async () => {
    if (!context.can_delete_workflows || !window.confirm("Permanently delete every cancelled pharmacy request? This cannot be undone.")) return;
    setWorkflowBusy(true);
    setLoadError("");
    try {
      const { data, error: deleteError } = await client.rpc("admin_delete_cancelled_pharmacy_requests");
      if (deleteError) throw deleteError;
      setNotice(`${data || 0} cancelled pharmacy requests deleted and recorded in the audit trail.`);
      await loadData();
    } catch (caught) {
      setLoadError(caught.message || "Cancelled pharmacy requests could not be deleted.");
    } finally {
      setWorkflowBusy(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    if (!authorized) return undefined;
    let active = true;
    const recordPresence = async () => {
      try {
        const { error: rpcError } = await client.rpc("admin_record_presence");
        if (rpcError) throw rpcError;
        if (active) setPresenceError("");
      } catch (caught) {
        if (active) setPresenceError(getAdminOperationError(caught, "Live team presence could not be updated."));
      }
    };
    const refreshTeam = async () => {
      if (!context?.can_manage_team) return;
      try {
        const { data, error: rpcError } = await client.rpc("admin_list_team");
        if (rpcError) throw rpcError;
        if (!active) return;
        setTeam((current) => {
          const avatars = new Map(current.map((member) => [member.user_id, member.avatar_url]));
          return (data || []).map((member) => ({ ...member, avatar_url: avatars.get(member.user_id) || "" }));
        });
      } catch (caught) {
        if (active) setLoadError(getAdminOperationError(caught, "Could not refresh administrator presence."));
      }
    };
    const refresh = async () => {
      await recordPresence();
      void refreshTeam();
    };
    void refresh();
    const timer = window.setInterval(refresh, 45000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [authorized, client, context?.can_manage_team, presenceRetry]);

  const retryPresence = () => setPresenceRetry((current) => current + 1);

  const loadDoctorOperations = useCallback(async () => {
    if (!context?.can_manage_doctor_operations) return;
    setDoctorOperationsLoading(true);
    setLoadError("");
    try {
      const [overviewResult, policyResult] = await Promise.all([
        client.rpc("admin_doctor_wallet_overview", { p_settlement_date: settlementDate }),
        client.rpc("admin_get_mcdn_withdrawal_requirement"),
      ]);
      if (overviewResult.error) throw overviewResult.error;
      if (policyResult.error) throw policyResult.error;
      if (typeof policyResult.data !== "boolean") {
        throw new Error("Doctor withdrawal policy returned no setting.");
      }
      setDoctorOperations(overviewResult.data);
      if (overviewResult.data?.settings) setDoctorSettings(overviewResult.data.settings);
      setRequireMcdnApprovalForWithdrawal(policyResult.data);
    } catch (caught) {
      setLoadError(caught.message || "Could not load doctor settlement controls.");
    } finally {
      setDoctorOperationsLoading(false);
    }
  }, [client, context?.can_manage_doctor_operations, settlementDate]);

  const saveMcdnWithdrawalRequirement = async (required) => {
    setDoctorBusy("withdrawal-policy");
    setLoadError("");
    try {
      const { error: policyError } = await client.rpc("admin_set_mcdn_withdrawal_requirement", {
        p_required: required,
      });
      if (policyError) throw policyError;
      setRequireMcdnApprovalForWithdrawal(required);
      setNotice(required
        ? "MDCN approval is now required for withdrawals."
        : "MDCN approval is no longer required for withdrawals.");
    } catch (caught) {
      setLoadError(caught.message || "Could not update the withdrawal policy.");
    } finally {
      setDoctorBusy("");
    }
  };

  useEffect(() => {
    if (tab === "doctor-operations") loadDoctorOperations();
  }, [loadDoctorOperations, tab]);

  const saveDoctorSettings = async (event) => {
    event.preventDefault();
    setDoctorBusy("settings");
    setLoadError("");
    try {
      const { error } = await client.rpc("admin_update_doctor_wallet_settings", {
        p_lab_percentage: Number(doctorSettings.lab_percentage),
        p_pharmacy_percentage: Number(doctorSettings.pharmacy_percentage),
        p_minimum_reserve_usd: Number(doctorSettings.minimum_reserve_usd),
        p_usd_ngn_rate: Number(doctorSettings.usd_ngn_rate),
        p_payout_safety_buffer_ngn: Number(doctorSettings.payout_safety_buffer_ngn),
      });
      if (error) throw error;
      setNotice("Doctor wallet settings saved.");
      await loadDoctorOperations();
    } catch (caught) {
      setLoadError(caught.message || "Could not save doctor wallet settings.");
    } finally {
      setDoctorBusy("");
    }
  };

  const postDoctorSettlement = async () => {
    setDoctorBusy("settlement");
    setLoadError("");
    try {
      const { data, error } = await client.rpc("admin_post_doctor_earnings", {
        p_settlement_date: settlementDate,
      });
      if (error) throw error;
      setNotice(`${data?.posted_count || 0} earnings posted for ${settlementDate}.`);
      await loadDoctorOperations();
    } catch (caught) {
      setLoadError(caught.message || "Could not post doctor earnings.");
    } finally {
      setDoctorBusy("");
    }
  };

  const sendDoctorBroadcast = async (event) => {
    event.preventDefault();
    setDoctorBusy("broadcast");
    setLoadError("");
    try {
      const { data, error } = await client.rpc("admin_broadcast_doctors", {
        p_subject: broadcastSubject,
        p_body: broadcastBody,
      });
      if (error) throw error;
      setNotice(`Doctor broadcast queued${data ? ` (${data})` : ""}.`);
      setBroadcastSubject("");
      setBroadcastBody("");
      await loadDoctorOperations();
    } catch (caught) {
      setLoadError(caught.message || "Could not send the doctor broadcast.");
    } finally {
      setDoctorBusy("");
    }
  };

  const loadPaystackBalance = async () => {
    setDoctorBusy("paystack");
    setPaystackBalanceError("");
    try {
      const { data, error } = await client.functions.invoke("paystack-treasury", {
        body: { action: "balance" },
      });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);
      setPaystackBalance(data);
    } catch (caught) {
      setPaystackBalanceError(caught.message || "Could not load Paystack balance.");
    } finally {
      setDoctorBusy("");
    }
  };

  const approve = async (doctorId) => {
    setBusyId(doctorId);
    setLoadError("");
    try {
      const { error: approvalError } = await client.rpc("admin_approve_doctor", { p_doctor_id: doctorId });
      if (approvalError) throw approvalError;
      setApplications((current) => current.filter((application) => application.id !== doctorId));
      setSummary((current) => current && ({
        ...current,
        pending_doctors: Math.max(0, current.pending_doctors - 1),
        active_doctors: current.active_doctors + 1,
      }));
      setNotice("Credential review recorded. This does not grant or change the doctor’s workspace access.");
    } catch (caught) {
      setLoadError(caught.message || "Doctor approval failed.");
    } finally {
      setBusyId("");
    }
  };

  const inviteAdmin = async (event) => {
    event.preventDefault();
    setBusyId("invite");
    setLoadError("");
    setNotice("");
    try {
      const { data: inviteResult, error: inviteError } = await client.functions.invoke("admin-invite", {
        body: { email: inviteEmail.trim(), tierId: inviteTier },
      });
      if (inviteError) throw inviteError;
      const email = inviteEmail.trim();
      setInviteEmail("");
      setNotice(inviteResult?.existingAccount
        ? inviteResult.alreadyMember
          ? `${email} is already on the administrator team. The current tier has not been changed.`
          : inviteResult.emailVerified
            ? `Existing account ${email} was added to the administrator team. They can sign in with their current credentials.`
            : `Existing account ${email} was added, but its email is not confirmed yet. Ask them to verify their existing account before signing in.`
        : `Administrator invitation sent to ${email}.`);
      await loadData();
    } catch (caught) {
      setLoadError(await getEdgeFunctionError(caught, "admin-invite", "Administrator invitation failed."));
    } finally {
      setBusyId("");
    }
  };

  const createTier = async (event) => {
    event.preventDefault();
    setBusyId("tier");
    setLoadError("");
    setNotice("");
    try {
      const { error: createError } = await client.rpc("admin_create_tier", {
        p_name: tierName.trim(),
        p_preset: tierPreset,
      });
      if (createError) throw createError;
      setTierName("");
      setNotice("Administrator tier created.");
      await loadData();
    } catch (caught) {
      setLoadError(caught.message || "Could not create the administrator tier.");
    } finally {
      setBusyId("");
    }
  };

  const updateTier = async (tier, values) => {
    setBusyId(tier.id);
    setLoadError("");
    setNotice("");
    try {
      const { error: updateError } = await client.rpc("admin_update_tier", {
        p_tier_id: tier.id,
        p_name: values.name,
        p_preset: tier.preset === "owner" ? "owner" : values.preset,
        p_capabilities: tier.preset === "owner"
          ? ["view_dashboard", "review_doctors", "manage_team", "manage_tiers"]
          : values.capabilities,
      });
      if (updateError) throw updateError;
      setNotice(`Administrator position updated: ${values.name}.`);
      await loadData();
    } catch (caught) {
      setLoadError(caught.message || "Could not update this administrator position.");
    } finally {
      setBusyId("");
    }
  };

  const removeMember = async (member) => {
    if (!window.confirm(`Remove administrator access for ${member.email}?`)) return;
    setBusyId(member.user_id);
    setLoadError("");
    setNotice("");
    try {
      const { error: removeError } = await client.rpc("admin_remove_member", { p_user_id: member.user_id });
      if (removeError) throw removeError;
      setTeam((current) => current.filter((item) => item.user_id !== member.user_id));
      setNotice(`Administrator access removed for ${member.email}.`);
    } catch (caught) {
      setLoadError(caught.message || "Could not remove this administrator.");
    } finally {
      setBusyId("");
    }
  };

  const assignMemberTier = async (member, tierId) => {
    setBusyId(member.user_id);
    setLoadError("");
    setNotice("");
    try {
      const { error: assignError } = await client.rpc("admin_assign_tier", {
        p_user_id: member.user_id,
        p_tier_id: tierId,
      });
      if (assignError) throw assignError;
      const assignedTier = tiers.find((tier) => tier.id === tierId);
      if (assignedTier) {
        setTeam((current) => current.map((item) => item.user_id === member.user_id
          ? { ...item, tier_id: assignedTier.id, tier_name: assignedTier.name, preset: assignedTier.preset }
          : item));
      }
      await loadData();
      setNotice(`Administrator tier updated for ${member.email}.`);
    } catch (caught) {
      setLoadError(caught.message || "Could not update this administrator tier.");
    } finally {
      setBusyId("");
    }
  };

  const updatePartnerSite = async (site, values) => {
    setBusyId(site.id);
    setLoadError("");
    setNotice("");
    try {
      const { error: updateError } = await client.rpc("admin_update_partner_site", {
        p_organization_id: site.id,
        p_name: values.name,
        p_active: values.active,
      });
      if (updateError) throw updateError;
      setNotice(`Partner access updated for ${values.name}.`);
      await loadData();
    } catch (caught) {
      setLoadError(caught.message || "Could not update partner access.");
    } finally {
      setBusyId("");
    }
  };

  const invitePartner = async (event) => {
    event.preventDefault();
    setBusyId("partner-invite");
    setLoadError("");
    setNotice("");
    setPartnerInviteError("");
    setPartnerInviteNotice("");
    try {
      const { data: inviteResult, error: inviteError } = await client.functions.invoke("partner-invite", {
        body: { email: partnerEmail.trim(), displayName: partnerName.trim(), role: partnerRole },
      });
      if (inviteError) throw new Error(await getFunctionErrorMessage(inviteError, "Partner invitation failed."));
      if (inviteResult?.error) throw new Error(inviteResult.error);
      setPartnerInviteNotice(inviteResult?.existingAccount
        ? `Existing RoseHeal sign-in provisioned for ${partnerEmail.trim()}.`
        : `Partner invitation sent to ${partnerEmail.trim()}.`);
      setPartnerEmail("");
      setPartnerName("");
      await loadData();
    } catch (caught) {
      setPartnerInviteError(await getFunctionErrorMessage(caught, "Partner invitation failed."));
    } finally {
      setBusyId("");
    }
  };

  const updatePartnerUser = async (member, values) => {
    setBusyId(member.user_id);
    setLoadError("");
    setNotice("");
    try {
      const { error: updateError } = await client.rpc("admin_update_partner_user", {
        p_user_id: member.user_id,
        p_display_name: values.display_name,
        p_verification_status: values.verification_status,
        p_role: member.role,
      });
      if (updateError) throw updateError;
      setNotice(`Partner account updated for ${values.display_name}.`);
      await loadData();
    } catch (caught) {
      setLoadError(caught.message || "Could not update this partner account.");
    } finally {
      setBusyId("");
    }
  };

  const provisionExistingPartner = async (event) => {
    event.preventDefault();
    setBusyId("existing-partner");
    setLoadError("");
    try {
      const { error } = await client.rpc("admin_provision_partner", {
        p_user_id: existingAccountId,
        p_role: existingAccountRole,
        p_display_name: existingAccountName,
      });
      if (error) throw error;
      setNotice("Existing sign-in was provisioned as a partner account.");
      setExistingAccountId("");
      setExistingAccountName("");
      await loadData();
    } catch (caught) {
      setLoadError(caught.message || "Could not provision the existing account.");
    } finally {
      setBusyId("");
    }
  };

  const reviewPartnerAccessRequest = async (request, approve) => {
    setBusyId(request.request_id);
    setLoadError("");
    setNotice("");
    try {
      const { error: reviewError } = await client.rpc("admin_review_partner_access_request", {
        p_request_id: request.request_id,
        p_approve: approve,
      });
      if (reviewError) throw reviewError;
      setNotice(approve
        ? `Partner access approved for ${request.email}.`
        : `Partner access request declined for ${request.email}.`);
      await loadData();
    } catch (caught) {
      setLoadError(caught.message || "Could not review this partner access request.");
    } finally {
      setBusyId("");
    }
  };

  const updateDoctorAccount = async (member, status) => {
    setBusyId(member.user_id);
    setLoadError("");
    try {
      const { error } = await client.rpc("admin_update_doctor_account", {
        p_doctor_id: member.user_id,
        p_verification_status: status,
      });
      if (error) throw error;
      setNotice("Doctor account access updated.");
      await loadData();
    } catch (caught) {
      setLoadError(caught.message || "Could not update doctor account access.");
    } finally {
      setBusyId("");
    }
  };

  const removeClinicalAccess = async (member) => {
    const workspaceName = member.role === "doctor" ? "doctor" : member.role === "lab" ? "laboratory" : "pharmacy";
    if (!window.confirm(`Remove ${member.display_name || member.email}'s ${workspaceName} access? Their sign-in will remain, and other portal access will not be affected.`)) return;
    setBusyId(member.user_id);
    setLoadError("");
    try {
      const { data, error } = await client.functions.invoke("admin-delete-account", {
        body: { user_id: member.user_id, role: member.role },
      });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);
      setNotice(data?.otherAccessRetained
        ? `${workspaceName} access was removed for ${member.display_name || member.email}. Their other portal membership and sign-in remain.`
        : `${workspaceName} access was removed for ${member.display_name || member.email}. Their sign-in remains, but they no longer have a clinical portal membership.`);
      await loadData();
    } catch (caught) {
      setLoadError(caught.message || "Could not remove workspace access.");
    } finally {
      setBusyId("");
    }
  };

  const saveAdminProfile = async (event) => {
    event.preventDefault();
    setProfileSaving(true);
    setLoadError("");
    setNotice("");
    try {
      const { error: updateError } = await client.from("admin_profiles").upsert({
        user_id: user.id,
        display_name: adminProfile.display_name.trim(),
        avatar_path: adminProfile.avatar_path || null,
        updated_at: new Date().toISOString(),
      }, { onConflict: "user_id" });
      if (updateError) throw updateError;
      setNotice("Administrator profile saved.");
    } catch (caught) {
      setLoadError(caught.message || "Could not save your administrator profile.");
    } finally {
      setProfileSaving(false);
    }
  };

  const uploadAdminAvatar = async (event, targetUserId = user.id, targetName = adminProfile.display_name) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setProfilePhotoBusy(true);
    setLoadError("");
    try {
      const avatarPath = await uploadProfileAvatar(client, "admin", targetUserId, file);
      if (targetUserId === user.id) {
        const { error: updateError } = await client.from("admin_profiles").upsert({
          user_id: user.id,
          display_name: targetName.trim(),
          avatar_path: avatarPath,
          updated_at: new Date().toISOString(),
        }, { onConflict: "user_id" });
        if (updateError) throw updateError;
        setAdminProfile((current) => ({ ...current, avatar_path: avatarPath }));
        setAdminAvatarUrl(await getProfileAvatarUrl(client, avatarPath));
      }
      await loadData();
    } catch (caught) {
      setLoadError(getAdminOperationError(caught, "Could not upload the administrator photo."));
    } finally {
      setProfilePhotoBusy(false);
    }
  };

  const transferOwnership = async (event) => {
    event.preventDefault();
    const target = team.find((member) => member.user_id === transferTarget);
    if (!target || !window.confirm(`Transfer RoseHeal ownership to ${target.email}? Your account will be moved to the selected non-owner tier and signed out.`)) return;
    setBusyId("transfer");
    setLoadError("");
    setNotice("");
    try {
      const { error: transferError } = await client.rpc("admin_transfer_ownership", {
        p_target_user_id: target.user_id,
        p_previous_owner_tier_id: previousOwnerTier,
      });
      if (transferError) throw transferError;
      await onSignOut();
    } catch (caught) {
      setLoadError(caught.message || "Ownership transfer failed.");
      setBusyId("");
    }
  };

  if (user && context?.mfa_required) {
    return <AdminMfaGate
      client={client}
      onVerified={acceptVerifiedContext}
      onSignOut={onSignOut}
      externalError={error}
      theme={theme}
      setTheme={setTheme}
    />;
  }

  if (!user || !authorized) {
    return (
      <div className="cl" data-theme={theme}>
        {user
          ? <div className="entry admin-entry"><div className="wrap"><header className="bar"><div className="brand"><span className="mark" />RoseHeal</div><ThemeToggle theme={theme} setTheme={setTheme} /></header><div className="solo"><section className="gate">
            <span className="pill lg">Restricted access</span><h2 className="serif">Not an administrator</h2>
            <p className="note">This account has no administrator tier. Portal links and team invitations never grant administrator access on their own.</p>
            <button className="btn signout-button" style={{ marginTop: 20 }} onClick={onSignOut}><Icon n="logout" s={18} />Sign out</button>
            {error && <p role="alert" className="st warn">{error}</p>}
          </section></div></div></div>
          : <AdminSignIn client={client} error={error} theme={theme} setTheme={setTheme} />}
      </div>
    );
  }

  return (
    <div className={`cl admin-app${compact ? " compact" : ""}`} data-theme={theme}>
      <div className="admin-layout">
        {navigationOpen && <button className="admin-drawer-backdrop" aria-label="Close navigation" onClick={() => setNavigationOpen(false)} />}
        <aside id="admin-navigation" className={`admin-sidebar${navigationOpen ? " is-open" : ""}`}>
          <div className="brandwrap"><span className="mark" /><span>RoseHeal</span></div>
          <span className="admin-sidebar-label">ADMINISTRATION</span>
          <nav className="admin-nav" aria-label="Administrator sections">
            {["overview", ...(context.can_review_doctors ? ["applications"] : []), ...(context.can_manage_team ? ["team"] : []), ...(context.can_manage_partner_access ? ["partner-access"] : []), ...(context.can_manage_support ? ["support"] : []), ...(context.can_manage_workflows ? ["requests"] : []), ...(context.can_manage_doctor_operations ? ["doctor-operations"] : []), "profile", "settings"].map((item) => (
              <button key={item} className={tab === item ? "active" : ""} aria-current={tab === item ? "page" : undefined} onClick={() => { setTab(item); setNavigationOpen(false); }}>
                <span className="admin-nav-icon"><Icon n={ADMIN_NAV_ICONS[item]} s={17} /></span>
                <span className="admin-nav-label">{item === "overview" ? "Overview" : item === "applications" ? "Credential review" : item === "team" ? "Team & roles" : item === "partner-access" ? "Partners" : item === "support" ? "Support" : item === "requests" ? "Requests" : item === "doctor-operations" ? "Earnings" : item === "profile" ? "My profile" : "Settings"}</span>
                {item === "applications" && applications.length > 0 && <em aria-label={`${applications.length} optional credential checks pending`}>{applications.length > 99 ? "99+" : applications.length}</em>}
                {item === "partner-access" && partnerAccessRequests.length > 0 && <em aria-label={`${partnerAccessRequests.length} partner requests pending`}>{partnerAccessRequests.length > 99 ? "99+" : partnerAccessRequests.length}</em>}
              </button>
            ))}
          </nav>
          <div className="admin-sidebar-bottom">
            <button className="btn signout-button" onClick={onSignOut}><Icon n="logout" s={18} />Sign out</button>
          </div>
        </aside>

        <main className="admin-main">
          <header className="admin-topbar">
            <div className="admin-topbar-title">
              <button className="admin-menu-toggle" aria-label={navigationOpen ? "Close navigation" : "Open navigation"} aria-expanded={navigationOpen} aria-controls="admin-navigation" onClick={() => setNavigationOpen((open) => !open)}><Icon n={navigationOpen ? "x" : "menu"} s={20} /></button>
              <div className="admin-topbar-copy"><span className="admin-eyebrow">CAREFULLY GOVERNED ACCESS</span><h1>{tab === "overview" ? "Executive overview" : tab === "applications" ? "Credential review" : tab === "team" ? "Team & access" : tab === "partner-access" ? "Partner access" : tab === "support" ? "Support inbox" : tab === "requests" ? "Workflow requests" : tab === "doctor-operations" ? "Doctor earnings" : tab === "profile" ? "My profile" : tab === "settings" ? "Settings" : "Administrator"}</h1></div>
            </div>
            <div className="admin-topbar-actions">
              <ThemeToggle theme={theme} setTheme={(nextTheme) => {
                try {
                  window.localStorage.setItem("carelink.admin.theme", nextTheme);
                } catch (caught) {
                  setLoadError(caught.message || "Could not save this theme preference.");
                }
                setTheme(nextTheme);
              }} />
              <div className="admin-notification-wrap">
                <button className="admin-notification-button" aria-label={`Notifications${notifications.some((item) => !item.read_at) ? `, ${notifications.filter((item) => !item.read_at).length} unread` : ""}`} aria-expanded={notificationsOpen} onClick={openNotifications}>
                  <Icon n="bell" s={19} />{notifications.some((item) => !item.read_at) && <em>{notifications.filter((item) => !item.read_at).length}</em>}
                </button>
              </div>
              <div className="admin-profile-menu">
              <button className="admin-identity" aria-label={`Profile menu, ${adminDisplayName}`} title={adminDisplayName} aria-haspopup="menu" aria-expanded={profileMenuOpen} onClick={() => setProfileMenuOpen((open) => !open)}><Avatar name={adminDisplayName} cls="sm" src={adminAvatarUrl} /></button>
              {profileMenuOpen && <><button className="admin-menu-overlay" aria-label="Close profile menu" onClick={() => setProfileMenuOpen(false)} /><div className="admin-profile-dropdown" role="menu"><div className="admin-profile-summary"><div className="admin-profile-person-card"><Avatar name={adminDisplayName} cls="sm" src={adminAvatarUrl} /><b>{adminDisplayName}</b></div><div className="admin-profile-role-chip"><Icon n="shield" s={16} /><span>{context.tier_name}</span></div></div><WorkspaceLinks client={client} currentPortal="admin" /><button role="menuitem" onClick={() => { setTab("overview"); setProfileMenuOpen(false); }}><Icon n="chart" s={17} /><span>Admin dashboard</span></button><button role="menuitem" onClick={() => { setTab("profile"); setProfileMenuOpen(false); }}><Icon n="user" s={17} /><span>My profile</span></button><button role="menuitem" onClick={() => { setTab("settings"); setProfileMenuOpen(false); }}><Icon n="shield" s={17} /><span>Settings</span></button><button role="menuitem" className="signout-button" onClick={() => { setProfileMenuOpen(false); onSignOut(); }}><Icon n="logout" s={17} /><span>Sign out</span></button></div></>}
              </div>
            </div>
          </header>

          {notificationsOpen && <NotificationInbox
            notifications={notifications}
            loading={notificationsLoading}
            error={notificationError}
            admin
            onClose={closeNotifications}
            onRefresh={loadNotifications}
            onMarkRead={markNotificationRead}
          />}

          <div className="admin-content">
            {error && <p role="alert" className="admin-alert">{error}</p>}
            {loadError && <p role="alert" className="admin-alert">{loadError} <button type="button" className="lnk" disabled={loading} onClick={loadData}>{loading ? "Retrying…" : "Try again"}</button></p>}
            {presenceError && !context.can_manage_team && <p role="status" className="admin-alert">Live team presence could not be updated: {presenceError} <button type="button" className="lnk" onClick={retryPresence}>Retry</button></p>}
            {notice && <p role="status" className="admin-notice">{notice}</p>}
            {tab === "overview" && <>
              <section className="admin-welcome"><div><span className="admin-eyebrow">ROSEHEAL CONTROL CENTER</span><h2>Good day, {adminProfile.display_name || context.tier_name}</h2><p>Monitor access, verification and partner readiness from one secure workspace.</p></div><button className="btn line" disabled={loading} onClick={loadData}>{loading ? "Refreshing…" : "Refresh dashboard"}</button></section>
              <div className="admin-metrics">
                <Metric label="Credential reviews" value={summary?.pending_doctors} detail="Manual checks; workspace access is not gated" tone="amber" loading={loading} onClick={() => setOverviewDetail({ kind: "pending" })} />
                <Metric label="Active doctors" value={summary?.active_doctors} detail="Doctor workspace access is available" tone="violet" loading={loading} onClick={() => setOverviewDetail({ kind: "verified" })} />
                <Metric label="Active partner sites" value={summary?.active_partners} detail="Laboratory and pharmacy organizations" tone="teal" loading={loading} onClick={() => setOverviewDetail({ kind: "partners" })} />
                <Metric label="Suspended accounts" value={summary?.suspended_accounts} detail="Accounts blocked from access" tone="rose" loading={loading} onClick={() => setOverviewDetail({ kind: "suspended" })} />
                <Metric label="Administrator team" value={summary?.admin_team} detail="Privileged accounts" tone="slate" loading={loading} onClick={() => setOverviewDetail({ kind: "team" })} />
                <Metric label="Patient pathways" value={summary?.total_cases} detail="Total cases in the system" tone="violet" loading={loading} onClick={() => setOverviewDetail({ kind: "cases" })} />
                <Metric label="Lab requests" value={summary?.lab_requests} detail="Diagnostic workflows" tone="teal" loading={loading} onClick={() => setOverviewDetail({ kind: "lab" })} />
                <Metric label="Prescriptions" value={summary?.prescriptions} detail="Medication workflows" tone="amber" loading={loading} onClick={() => setOverviewDetail({ kind: "prescriptions" })} />
              </div>
              <WorkflowInspector detail={overviewDetail} onClose={() => setOverviewDetail(null)} applications={applications} team={team} workflowRecords={workflowRecords} onOpenSupport={(record) => { setNotice(`Opening support for ${record.patient_name || record.display_name || record.name || record.request_code || record.email || "this record"}.`); setOverviewDetail(null); setTab("support"); }} />
              <section className="admin-chart-grid">
                <article className="admin-chart-card">
                  <div className="admin-chart-heading"><div><span className="admin-eyebrow">WORKFLOW MIX</span><h3>Platform activity</h3></div><span>Live totals</span></div>
                  <div className="admin-chart-layout">
                    <DonutChart label="Records" items={[
                      { label: "Cases", value: summary?.total_cases || 0, color: "#765ce9" },
                      { label: "Lab", value: summary?.lab_requests || 0, color: "#1ba88e" },
                      { label: "Rx", value: summary?.prescriptions || 0, color: "#e2a23f" },
                    ]} />
                    <div className="admin-chart-legend">
                      <span><i style={{ background: "#765ce9" }} />Cases <b>{summary?.total_cases || 0}</b></span>
                      <span><i style={{ background: "#1ba88e" }} />Lab requests <b>{summary?.lab_requests || 0}</b></span>
                      <span><i style={{ background: "#e2a23f" }} />Prescriptions <b>{summary?.prescriptions || 0}</b></span>
                    </div>
                  </div>
                </article>
                <article className="admin-chart-card">
                  <div className="admin-chart-heading"><div><span className="admin-eyebrow">ACCESS HEALTH</span><h3>Account status</h3></div><span>Current</span></div>
                  <MiniBarChart label="Account status" items={[
                    { label: "Active doctors", value: summary?.active_doctors || 0, color: "#765ce9" },
                    { label: "Review queue", value: summary?.pending_doctors || 0, color: "#e2a23f" },
                    { label: "Suspended", value: summary?.suspended_accounts || 0, color: "#d55379" },
                    { label: "Partners", value: summary?.active_partners || 0, color: "#1ba88e" },
                  ]} />
                </article>
              </section>
              <section className="admin-panel">
                <div className="admin-panel-heading"><div><span className="admin-eyebrow">ACCESS CONTROL</span><h2>Your administrator tier</h2></div><span className={`tier-chip tier-${context.preset}`}>{context.tier_name}</span></div>
                <p>{context.can_manage_tiers
                  ? "CEO access to dashboard, optional credential review, partner support and operations, lab/pharmacy request management, partner access, team management, and tier governance."
                  : [
                    "Dashboard access",
                    context.can_review_doctors && "optional doctor credential review",
                    context.can_view_activity && "administrator audit activity",
                    context.can_manage_support && "partner support inbox",
                    context.can_manage_partner_access && "partner access management",
                    context.can_manage_doctor_operations && "doctor earnings and withdrawal controls",
                    context.can_manage_workflows && "lab and pharmacy request management",
                  ].filter(Boolean).join(" · ")}</p>
              </section>
              {context.can_view_activity && <section className="admin-panel">
                <div className="admin-panel-heading"><div><span className="admin-eyebrow">AUDIT TRAIL</span><h2>Recent administrator activity</h2></div></div>
                {activity.map((item) => <div className="admin-activity-row" key={item.id}><span className="admin-activity-mark" /><div><b>{ACTIVITY_LABELS[item.action] || "Administrator activity"}</b><small>{item.actor_email || "System administrator"}{item.subject_email ? ` · ${item.subject_email}` : ""}{item.details?.tier_preset ? ` · ${item.details.tier_preset} tier` : ""}</small></div><time>{new Date(item.created_at).toLocaleString()}</time></div>)}
                {!activity.length && <p className="admin-muted">No administrator activity has been recorded yet.</p>}
              </section>}
              <section className="admin-panel">
                <div className="admin-panel-heading"><div><span className="admin-eyebrow">PARTNER NETWORK</span><h2>Organization readiness</h2><p>Only status and organization names are shown here; patient information is not exposed.</p></div></div>
                {(summary?.partner_sites || []).map((partner) => <div className="admin-partner-row" key={partner.name}><div><b>{partner.name}</b><small>{partner.role === "lab" ? "Diagnostic laboratory" : "Pharmacy"}</small></div><span className={`tier-chip ${partner.active ? "tier-reviewer" : "tier-viewer"}`}>{partner.active ? "Active" : "Inactive"}</span></div>)}
              </section>
              {context.can_review_doctors && <section className="admin-panel"><div className="admin-panel-heading"><div><span className="admin-eyebrow">OPTIONAL CREDENTIAL REVIEW</span><h2>Manual checks</h2></div><button className="lnk" onClick={() => setTab("applications")}>View queue</button></div>
                {applications.slice(0, 3).map((application) => <div className="admin-compact-row" key={application.id}><div><b>{application.display_name || "Doctor"}</b><small>{application.contact_email} · MDCN {application.license_number || "not submitted · optional"}</small></div><button className="btn sm" disabled={Boolean(busyId)} onClick={() => approve(application.id)}>Mark reviewed</button></div>)}
                {!applications.length && <p className="admin-muted">No manual credential checks are waiting. Doctor workspace access does not depend on this queue.</p>}
              </section>}
            </>}

            {tab === "requests" && context.can_manage_workflows && <section className="admin-panel admin-request-manager">
              <div className="admin-panel-heading"><div><span className="admin-eyebrow">REQUEST OPERATIONS</span><h2>Doctor requests</h2><p>Review pharmacy and laboratory requests. CEO deletion is restricted to cancelled or declined items.</p></div>
                {requestType === "pharmacy" && context.can_delete_workflows && <button className="btn line sm" disabled={workflowBusy} onClick={deleteCancelledPharmacyRequests}>{workflowBusy ? "Deleting…" : "Delete all cancelled pharmacy requests"}</button>}
              </div>
              <div className="workflow-tabs" role="tablist" aria-label="Request category">
                <button type="button" role="tab" aria-selected={requestType === "pharmacy"} onClick={() => setRequestType("pharmacy")}>Pharmacy ({workflowRecords?.prescriptions?.length || 0})</button>
                <button type="button" role="tab" aria-selected={requestType === "lab"} onClick={() => setRequestType("lab")}>Laboratory ({workflowRecords?.lab_requests?.length || 0})</button>
              </div>
              {(requestType === "pharmacy" ? workflowRecords?.prescriptions || [] : workflowRecords?.lab_requests || []).map((record) => {
                const kind = requestType;
                const terminal = ["cancelled", "rejected"].includes(record.status);
                return <details className="admin-request-record" key={record.id}>
                  <summary><span><b>{record.patient_name || "Patient"}</b><small>{kind === "pharmacy" ? (record.items || []).map((item) => item.drug).join(", ") || "Handwritten prescription" : (record.tests || []).join(", ") || "Lab request"} · Doctor: {record.doctor_name || record.doctor_email || "Unknown"} · {record.created_at ? new Date(record.created_at).toLocaleString() : "Time unavailable"}</small></span><span className="tier-chip tier-reviewer">{record.status}</span><i className="patient-timeline-chevron" aria-hidden="true" /></summary>
                  <div className="admin-request-record-actions">
                    <button className="btn line sm" type="button" onClick={() => { setTab("overview"); setOverviewDetail({ kind: kind === "pharmacy" ? "prescriptions" : "lab" }); }}>Open request timeline</button>
                    {context.can_manage_support && <button className="btn line sm" type="button" onClick={() => { setSupportFilter(record.doctor_name || record.doctor_email || ""); setNotice(`Showing support conversations for ${record.doctor_name || record.doctor_email || "this doctor"}.`); setTab("support"); }}>Chat with doctor</button>}
                    {!context.can_manage_support && <span className="admin-muted">To message request participants, the CEO can also grant partner-support access.</span>}
                    {context.can_delete_workflows && terminal && <button className="admin-remove" type="button" disabled={workflowBusy} onClick={() => deleteWorkflowRequest(kind, record.id)}>Delete request</button>}
                  </div>
                </details>;
              })}
              {!(requestType === "pharmacy" ? workflowRecords?.prescriptions : workflowRecords?.lab_requests)?.length && <div className="admin-empty"><strong>No requests recorded</strong><span>Requests from doctors will appear here.</span></div>}
            </section>}

            {tab === "support" && context.can_manage_support && <AdminSupportInbox client={client} user={user} initialFilter={supportFilter} />}

            {tab === "applications" && context.can_review_doctors && <section className="admin-panel">
              <div className="admin-panel-heading"><div><span className="admin-eyebrow">OPTIONAL CREDENTIAL REVIEW</span><h2>Manual credential checks</h2><p>Doctors already have workspace access. Review any submitted credentials separately; MDCN is optional.</p></div><button className="btn line" disabled={loading} onClick={loadData}>Refresh</button></div>
              {loading ? <p className="admin-muted">Loading applications…</p> : applications.length === 0
                ? <div className="admin-empty"><strong>All caught up</strong><span>There are no optional credential checks waiting for review.</span></div>
                : applications.map((application) => <article className="admin-application" key={application.id}>
                  <div className="admin-application-info">
                    <div className="admin-application-person">
                      <span className="admin-application-avatar" aria-hidden="true">{(application.display_name || "D").split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase()}</span>
                      <div><span className="admin-eyebrow">DOCTOR ACCOUNT</span><strong>{application.display_name || "Doctor"}</strong></div>
                    </div>
                    <div className="admin-application-details">
                      <div className="admin-application-email"><span>Email</span><b>{application.contact_email || "No email provided"}</b></div>
                      <div className="admin-application-registration"><span>MDCN registration</span><b className={application.license_number ? "verified" : "optional"}>{application.license_number || "Not added · optional at this stage"}</b></div>
                    </div>
                  </div>
                  <button className="btn sm" disabled={Boolean(busyId)} onClick={() => approve(application.id)}>{busyId === application.id ? "Updating…" : "Mark review complete"}</button>
                </article>)}
              {context.can_manage_team && <>
                <div className="admin-panel-heading admin-doctor-account-heading"><div><span className="admin-eyebrow">DOCTOR ACCOUNT MANAGEMENT</span><h2>Manage existing doctors</h2><p>Suspend doctors or remove doctor access while preserving their shared sign-in and other portal memberships.</p></div></div>
                <div className="admin-doctor-account-list">
                  {clinicalAccounts.filter((account) => account.role === "doctor").map((account) =>
                    <DoctorAccountEditor key={account.user_id} member={account} busy={busyId === account.user_id} onSave={updateDoctorAccount} onRemove={removeClinicalAccess} />
                  )}
                  {!clinicalAccounts.some((account) => account.role === "doctor") && <p className="admin-muted">No doctor accounts are available to manage.</p>}
                </div>
              </>}
            </section>}

            {tab === "team" && context.can_manage_team && <>
              <section className="admin-panel">
                <div className="admin-panel-heading"><div><span className="admin-eyebrow">ADMIN ACCESS</span><h2>Invite an administrator</h2><p>Invited team members receive access only after accepting their email invitation.</p></div></div>
                <form className="admin-form admin-invite-form" onSubmit={inviteAdmin}>
                  <label className="field"><span className="lbl">Team member email</span><input className="in" type="email" required value={inviteEmail} onChange={(event) => setInviteEmail(event.target.value)} placeholder="name@organization.com" /></label>
                  <label className="field"><span className="lbl">Administrator tier</span><select className="in" required value={inviteTier} onChange={(event) => setInviteTier(event.target.value)}><option value="" disabled>Select a tier</option>{assignableTiers.map((tier) => <option key={tier.id} value={tier.id}>{tier.name} · {tier.preset}</option>)}</select></label>
                  <button className="btn" type="submit" disabled={busyId === "invite" || !inviteTier}>{busyId === "invite" ? "Sending invitation…" : "Send invitation"}</button>
                </form>
              </section>
              {context.can_manage_tiers && <section className="admin-panel">
                <div className="admin-panel-heading"><div><span className="admin-eyebrow">CEO ACCESS CONTROL</span><h2>Manage positions and capabilities</h2><p>Edit the rank and access capabilities of every non-CEO tier. The CEO tier stays protected as the top position.</p></div></div>
                <form className="admin-form admin-tier-form" onSubmit={createTier}>
                  <label className="field"><span className="lbl">Tier name</span><input className="in" required minLength={2} maxLength={60} value={tierName} onChange={(event) => setTierName(event.target.value)} placeholder="e.g. Clinical governance lead" /></label>
                  <label className="field"><span className="lbl">Permission preset</span><select className="in" value={tierPreset} onChange={(event) => setTierPreset(event.target.value)}>{PRESETS.map((preset) => <option key={preset.value} value={preset.value}>{preset.label}</option>)}</select></label>
                  <button className="btn line" type="submit" disabled={busyId === "tier" || !tierName.trim()}>{busyId === "tier" ? "Creating…" : "Create tier"}</button>
                </form>
                <div className="admin-tier-list">{tiers.map((tier) => <TierEditor key={tier.id} tier={tier} busy={busyId === tier.id} onSave={updateTier} />)}</div>
              </section>}
              <section className="admin-panel">
                <div className="admin-panel-heading"><div><span className="admin-eyebrow">CURRENT ADMINS</span><h2>Administrator team</h2><p>Invitation acceptance, sign-in history, and recent dashboard activity.</p></div><button className="btn line" disabled={loading} onClick={loadData}>Refresh</button></div>
                <div className="admin-team-summary">
                  <span><b>{team.filter((member) => !member.email_verified).length}</b> invited</span>
                  <span><b>{team.filter((member) => member.email_verified).length}</b> accepted / confirmed</span>
                  <span><b>{team.filter((member) => getAdminTeamStatus(member).state === "online").length}</b> online</span>
                </div>
                {presenceError && <p className="admin-presence-warning" role="status">Live presence is unavailable. {presenceError} <button type="button" className="lnk" onClick={retryPresence}>Retry</button></p>}
                {team.filter((member) => !member.email_verified).length > 0 && <>
                  <h3 className="admin-team-group-heading">Invited · awaiting acceptance</h3>
                  {team.filter((member) => !member.email_verified).map((member) => {
                    const canManageMember = member.user_id !== user.id
                      && (context.preset === "owner" || PRESET_RANK[member.preset] < PRESET_RANK[context.preset]);
                    return <AdminTeamMemberRow key={member.user_id} member={member} canManageMember={canManageMember} busy={Boolean(busyId)} assignableTiers={assignableTiers} onAssign={assignMemberTier} onRemove={removeMember} />;
                  })}
                </>}
                {team.filter((member) => member.email_verified).length > 0 && <>
                  <h3 className="admin-team-group-heading">Accepted / email confirmed team members</h3>
                  {team.filter((member) => member.email_verified).map((member) => {
                    const canManageMember = member.user_id !== user.id
                      && (context.preset === "owner" || PRESET_RANK[member.preset] < PRESET_RANK[context.preset]);
                    return <AdminTeamMemberRow key={member.user_id} member={member} canManageMember={canManageMember} busy={Boolean(busyId)} assignableTiers={assignableTiers} onAssign={assignMemberTier} onRemove={removeMember} />;
                  })}
                </>}
                {!team.length && <p className="admin-muted">No additional administrators have been added.</p>}
              </section>
            </>}

            {tab === "partner-access" && context.can_manage_partner_access && <>
              <section className="admin-partner-hub">
                <div><span className="admin-eyebrow">PARTNER NETWORK</span><h2>Partner command</h2></div>
                <div className="admin-partner-hub-stats"><span><b>{partnerUsers.length}</b> partner accounts</span><span><b>{partnerUsers.filter((member) => member.verification_status === "active").length}</b> active staff</span><span><b>{partnerActivity.length}</b> recent actions</span></div>
              </section>
              <nav className="admin-partner-tabs" aria-label="Partner management sections">
                {[["staff", "Staff accounts"], ["organizations", "Organizations"], ["activity", "Activity log"]].map(([section, label]) => <button key={section} type="button" className={partnerSection === section ? "active" : ""} aria-current={partnerSection === section ? "page" : undefined} onClick={() => setPartnerSection(section)}>{label}</button>)}
                <button type="button" className="admin-partner-refresh" disabled={loading} onClick={loadData}>{loading ? "Refreshing…" : "Refresh data"}</button>
              </nav>
              {partnerSection === "staff" && <>
                <section className="admin-panel">
                  <div className="admin-panel-heading"><div><span className="admin-eyebrow">PARTNER ACCESS</span><h2>Access requests</h2></div><span className="tier-chip">{partnerAccessRequests.length} pending</span></div>
                  <div className="admin-partner-access-request-list">
                    {partnerAccessRequests.map((request) => (
                      <article className="admin-partner-access-request" key={request.request_id}>
                        <div><b>{request.display_name || request.email}</b><small>{request.email} · {request.role === "lab" ? "Laboratory" : "Pharmacy"} · {new Date(request.requested_at).toLocaleString()}</small></div>
                        <div className="admin-partner-access-request-actions">
                          <button type="button" className="admin-remove" disabled={Boolean(busyId)} onClick={() => reviewPartnerAccessRequest(request, false)}>{busyId === request.request_id ? "Reviewing…" : "Decline"}</button>
                          <button type="button" className="btn sm" disabled={Boolean(busyId)} onClick={() => reviewPartnerAccessRequest(request, true)}>{busyId === request.request_id ? "Reviewing…" : "Approve"}</button>
                        </div>
                      </article>
                    ))}
                    {!partnerAccessRequests.length && <div className="admin-empty"><strong>No pending access requests</strong><span>Partner requests will appear here for review.</span></div>}
                  </div>
                </section>
                <section className="admin-panel">
                  <div className="admin-panel-heading"><div><span className="admin-eyebrow">INVITATION-ONLY ACCESS</span><h2>Add partner staff</h2></div></div>
                  {partnerInviteError && <p className="admin-alert" role="alert">{partnerInviteError}</p>}
                  {partnerInviteNotice && <p className="admin-notice" role="status">{partnerInviteNotice}</p>}
                  {unprovisionedAccounts.length > 0 && <form className="admin-form admin-existing-partner-form" onSubmit={provisionExistingPartner}>
                    <div className="admin-panel-heading"><div><span className="admin-eyebrow">EXISTING SIGN-IN</span><h2>Provision existing account</h2></div></div>
                    <label className="field"><span className="lbl">Existing account</span><select className="in" required value={existingAccountId} onChange={(event) => setExistingAccountId(event.target.value)}><option value="">Select an unprovisioned account</option>{unprovisionedAccounts.map((account) => <option key={account.user_id} value={account.user_id}>{account.email} · {account.provider}</option>)}</select></label>
                    <label className="field"><span className="lbl">Display name</span><input className="in" required maxLength={100} value={existingAccountName} onChange={(event) => setExistingAccountName(event.target.value)} /></label>
                    <label className="field"><span className="lbl">Workspace</span><select className="in" value={existingAccountRole} onChange={(event) => setExistingAccountRole(event.target.value)}><option value="lab">Fastgate Diagnostic Laboratory</option><option value="pharmacy">Albany Pharmacy</option></select></label>
                    <button className="btn" type="submit" disabled={busyId === "existing-partner" || !existingAccountId || !existingAccountName.trim()}>{busyId === "existing-partner" ? "Provisioning…" : "Provision existing account"}</button>
                  </form>}
                  <form className="admin-form admin-partner-invite-form" onSubmit={invitePartner}>
                    <label className="field"><span className="lbl">Staff email</span><input className="in" type="email" required value={partnerEmail} onChange={(event) => setPartnerEmail(event.target.value)} placeholder="staff@organization.com" /></label>
                    <label className="field"><span className="lbl">Display name</span><input className="in" required maxLength={100} value={partnerName} onChange={(event) => setPartnerName(event.target.value)} placeholder="Staff member name" /></label>
                    <label className="field"><span className="lbl">Workspace</span><select className="in" value={partnerRole} onChange={(event) => setPartnerRole(event.target.value)}><option value="lab">Fastgate Diagnostic Laboratory</option><option value="pharmacy">Albany Pharmacy</option></select></label>
                    <button className="btn" type="submit" disabled={busyId === "partner-invite" || !partnerName.trim()}>{busyId === "partner-invite" ? "Sending invitation…" : "Invite staff member"}</button>
                  </form>
                </section>
                <section className="admin-panel">
                  <div className="admin-panel-heading"><div><span className="admin-eyebrow">INDIVIDUAL ACCOUNTS</span><h2>Partner staff roster</h2></div></div>
                  <div className="admin-partner-staff-list">
                    {partnerUsers.map((member) => <PartnerStaffEditor key={`${member.user_id}:${member.role}`} member={member} busy={busyId === member.user_id} onSave={updatePartnerUser} onRemove={removeClinicalAccess} />)}
                    {!partnerUsers.length && <div className="admin-empty"><strong>No partner accounts yet</strong><span>Invite approved laboratory or pharmacy staff above.</span></div>}
                  </div>
                </section>
              </>}
              {partnerSection === "organizations" && <section className="admin-panel">
                <div className="admin-panel-heading"><div><span className="admin-eyebrow">ORGANIZATION ACCESS</span><h2>Partner workspaces</h2></div></div>
                {partnerSites.map((site) => <PartnerSiteEditor key={site.id} site={site} busy={busyId === site.id} onSave={updatePartnerSite} />)}
              </section>}
              {partnerSection === "activity" && <section className="admin-panel">
                <div className="admin-panel-heading"><div><span className="admin-eyebrow">OPERATIONAL ACCOUNTABILITY</span><h2>Partner activity</h2></div></div>
                <div className="admin-partner-activity">
                  {partnerActivity.map((item) => <article className="admin-partner-activity-row" key={item.id}>
                    <span className={`admin-activity-mark ${item.role === "lab" ? "lab" : "pharmacy"}`} />
                    <div><b>{partnerEventLabel(item.event_type)}</b><small>{item.actor_name || item.actor_email || "Partner account"} · {item.actor_email || "Email unavailable"}</small></div>
                    <span className="admin-partner-org">{item.organization_name}</span>
                    <time>{new Date(item.created_at).toLocaleString()}</time>
                  </article>)}
                  {!partnerActivity.length && <div className="admin-empty"><strong>No partner activity recorded yet</strong><span>Operational actions will appear here with the staff account and time.</span></div>}
                </div>
              </section>}
            </>}

            {tab === "doctor-operations" && context.can_manage_doctor_operations && <section className="doctor-operations">
              <div className="admin-panel doctor-treasury">
                <div className="admin-panel-heading"><div><span className="admin-eyebrow">DOCTOR TREASURY</span><h2>Settlement and payout controls</h2><p>Post daily earnings, manage the $1 standby reserve and compare doctor liabilities with Paystack funds.</p></div><button className="btn line" disabled={doctorOperationsLoading} onClick={loadDoctorOperations}>{doctorOperationsLoading ? "Refreshing…" : "Refresh"}</button></div>
                <div className="doctor-treasury-grid">
                  <article><span>Doctor liabilities</span><b>{doctorOperations ? `₦${Number(doctorOperations.treasury?.doctor_liabilities_ngn || 0).toLocaleString()}` : "0"}</b><small>Total wallet balance owed</small></article>
                  <article><span>Available doctor funds</span><b>{doctorOperations ? `₦${Number(doctorOperations.treasury?.available_doctor_liabilities_ngn || 0).toLocaleString()}` : "0"}</b><small>Above the $1 standby reserve</small></article>
                  <article><span>Paystack available</span><b>{paystackBalance ? `₦${Number(paystackBalance.available_ngn || 0).toLocaleString()}` : "0"}</b><small>{paystackBalance?.currency || "NGN"} available balance</small></article>
                  <article><span>Paystack pending</span><b>{paystackBalance ? `₦${Number(paystackBalance.pending_ngn || 0).toLocaleString()}` : "0"}</b><small>Pending transfer funds</small></article>
                </div>
                <div className="doctor-treasury-actions">
                  <button className="btn line" disabled={doctorBusy === "paystack"} onClick={loadPaystackBalance}>{doctorBusy === "paystack" ? "Loading Paystack…" : "Refresh Paystack balance"}</button>
                  {paystackBalanceError && <p className="admin-alert" role="alert">{paystackBalanceError}</p>}
                  {paystackBalance && <div className={`doctor-treasury-gap ${treasuryGap < 0 ? "danger" : ""}`}><span>Usable payout margin</span><b>₦{treasuryGap.toLocaleString()}</b><small>{treasuryGap < 0 ? "Paystack balance is below the total doctor liability." : "Paystack balance covers the current doctor liability."}</small></div>}
                </div>
              </div>

              <div className="doctor-operation-grid">
                <form className="admin-panel doctor-settings-form" onSubmit={saveDoctorSettings}>
                  <div className="admin-panel-heading"><div><span className="admin-eyebrow">WALLET SETTINGS</span><h2>Doctor earning controls</h2><p>These values apply to future earnings and withdrawals.</p></div></div>
                  <label className="field"><span className="lbl">Lab earning percentage</span><input className="in" type="number" min="0" max="100" step="1" value={doctorSettings.lab_percentage} onChange={(event) => setDoctorSettings((current) => ({ ...current, lab_percentage: event.target.value }))} /></label>
                  <label className="field"><span className="lbl">Pharmacy earning percentage</span><input className="in" type="number" min="0" max="100" step="1" value={doctorSettings.pharmacy_percentage} onChange={(event) => setDoctorSettings((current) => ({ ...current, pharmacy_percentage: event.target.value }))} /></label>
                  <label className="field"><span className="lbl">Standby reserve (USD)</span><input className="in" type="number" min="0" step="0.01" value={doctorSettings.minimum_reserve_usd} onChange={(event) => setDoctorSettings((current) => ({ ...current, minimum_reserve_usd: event.target.value }))} /></label>
                  <label className="field"><span className="lbl">USD to NGN rate</span><input className="in" type="number" min="1" step="0.01" value={doctorSettings.usd_ngn_rate} onChange={(event) => setDoctorSettings((current) => ({ ...current, usd_ngn_rate: event.target.value }))} /></label>
                  <div className="doctor-reserve-preview"><span>Current reserve</span><b>${Number(doctorSettings.minimum_reserve_usd || 0)} ≈ ₦{Math.round(Number(doctorSettings.minimum_reserve_usd || 0) * Number(doctorSettings.usd_ngn_rate || 0)).toLocaleString()}</b></div>
                  <label className="field"><span className="lbl">Payout safety buffer (₦)</span><input className="in" type="number" min="0" step="1" value={doctorSettings.payout_safety_buffer_ngn} onChange={(event) => setDoctorSettings((current) => ({ ...current, payout_safety_buffer_ngn: event.target.value }))} /></label>
                  <ToggleRow className="admin-setting-row" label="Require approved MDCN for withdrawals" description="Only Admin-approved doctors can withdraw." checked={requireMcdnApprovalForWithdrawal} disabled={doctorOperationsLoading || Boolean(doctorBusy)} onChange={saveMcdnWithdrawalRequirement} />
                  <button className="btn" type="submit" disabled={doctorBusy === "settings"}>{doctorBusy === "settings" ? "Saving…" : "Save wallet settings"}</button>
                </form>

                <div className="admin-panel doctor-settlement">
                  <div className="admin-panel-heading"><div><span className="admin-eyebrow">DAILY SETTLEMENT</span><h2>Post doctor earnings</h2><p>Review confirmed patient spending for the selected day before posting it to doctor wallets.</p></div></div>
                  <label className="field"><span className="lbl">Settlement date</span><input className="in" type="date" value={settlementDate} onChange={(event) => setSettlementDate(event.target.value)} /></label>
                  <div className="doctor-settlement-summary">
                    <span><b>{doctorOperations?.settlement?.pending_count || 0}</b> pending records</span>
                    <span><b>₦{Number(doctorOperations?.settlement?.pending_amount_ngn || 0).toLocaleString()}</b> pending earnings</span>
                    <span><b>{doctorOperations?.settlement?.posted_count || 0}</b> already posted</span>
                  </div>
                  <div className="doctor-settlement-list">
                    {(doctorOperations?.settlement?.pending_records || []).map((record) => (
                      <article key={record.id}><div><b>{record.display_name || "Doctor"}</b><small>{record.source_type === "lab" ? "Lab" : "Pharmacy"} · {record.percentage}% earning</small></div><span>₦{Number(record.amount_ngn).toLocaleString()} spend</span><strong>+₦{Number(record.earning_ngn).toLocaleString()}</strong></article>
                    ))}
                    {!doctorOperations?.settlement?.pending_records?.length && <p className="admin-muted">No pending earnings for this date.</p>}
                  </div>
                  <button className="btn" disabled={doctorBusy === "settlement" || !doctorOperations?.settlement?.pending_count} onClick={postDoctorSettlement}>{doctorBusy === "settlement" ? "Posting…" : "Post selected day"}</button>
                </div>
              </div>

              <form className="admin-panel doctor-broadcast" onSubmit={sendDoctorBroadcast}>
                <div className="admin-panel-heading"><div><span className="admin-eyebrow">DOCTOR COMMUNICATION</span><h2>Broadcast to active doctors</h2><p>This creates an in-app notification and queues an email for every active doctor.</p></div></div>
                <label className="field"><span className="lbl">Subject</span><input className="in" maxLength={100} value={broadcastSubject} onChange={(event) => setBroadcastSubject(event.target.value)} required /></label>
                <label className="field"><span className="lbl">Message</span><textarea className="in" maxLength={220} value={broadcastBody} onChange={(event) => setBroadcastBody(event.target.value)} required /></label>
                <button className="btn" type="submit" disabled={doctorBusy === "broadcast" || !broadcastSubject.trim() || !broadcastBody.trim()}>{doctorBusy === "broadcast" ? "Sending…" : "Send to all active doctors"}</button>
                <div className="doctor-broadcast-history">
                  {(doctorOperations?.broadcasts || []).map((broadcast) => (
                    <article key={`${broadcast.created_at}-${broadcast.subject}`}><div><b>{broadcast.subject}</b><small>{broadcast.body}</small></div><span>{broadcast.recipient_count} app · {broadcast.email_queued_count} email</span><time>{new Date(broadcast.created_at).toLocaleString()}</time></article>
                  ))}
                  {!doctorOperations?.broadcasts?.length && <p className="admin-muted">No doctor broadcasts have been sent.</p>}
                </div>
              </form>
            </section>}

            {tab === "profile" && <section className="admin-profile-page">
              <div className="admin-profile-hero">
                <div className="admin-profile-identity">
                  <Avatar name={adminDisplayName} cls="lg" src={adminAvatarUrl} />
                  <div><span className="admin-eyebrow">ADMINISTRATOR ACCOUNT</span><h2>{adminDisplayName}</h2><span className="tier-chip tier-owner">{context.tier_name}</span></div>
                </div>
                <label className="btn line attachment-control">{profilePhotoBusy ? "Uploading…" : "Update photo"}<input className="attachment-input" type="file" accept="image/jpeg,image/png,image/webp" disabled={profilePhotoBusy} onChange={uploadAdminAvatar} /></label>
              </div>
              <div className="admin-profile-grid">
                <form className="admin-profile-editor" onSubmit={saveAdminProfile}>
                  <div className="admin-profile-card-heading"><span className="admin-eyebrow">PERSONAL DETAILS</span><h3>Profile settings</h3></div>
                  <label className="field"><span className="lbl">Display name</span><input className="in" value={adminProfile.display_name} maxLength={100} onChange={(event) => setAdminProfile((current) => ({ ...current, display_name: event.target.value }))} placeholder="Your name" /></label>
                  <button className="btn" type="submit" disabled={profileSaving || profilePhotoBusy}>{profileSaving ? "Saving…" : "Save profile"}</button>
                </form>
                <section className="admin-profile-account">
                  <div className="admin-profile-card-heading"><span className="admin-eyebrow">ACCOUNT</span><h3>Access identity</h3></div>
                  <div className="admin-profile-details">
                    <div><span>Account email</span><b>{user.email || "Email unavailable"}</b></div>
                    <div><span>Administrator tier</span><b>{context.tier_name}</b></div>
                    <div><span>Permission preset</span><b>{context.preset}</b></div>
                    <div><span>Sign-in method</span><b>{user.app_metadata?.provider || "Email verification"}</b></div>
                    <div><span>Last sign in</span><b>{user.last_sign_in_at ? new Date(user.last_sign_in_at).toLocaleString() : "Current session"}</b></div>
                    <div><span>Account ID</span><code>{user.id}</code></div>
                  </div>
                </section>
                <section className="admin-profile-account admin-linked-accounts"><LinkedAccounts client={client} authUserId={user.id} /></section>
              </div>
            </section>}

            {tab === "team" && context.can_manage_team && context.can_manage_tiers && <section className="admin-panel">
              <div className="admin-panel-heading"><div><span className="admin-eyebrow">OWNER TRANSFER</span><h2>Transfer platform ownership</h2><p>Transfer only to an existing administrator with a verified email and enrolled authenticator. The current owner is moved to a selected non-owner tier and signed out.</p></div></div>
              <form className="admin-form admin-transfer-form" onSubmit={transferOwnership}>
                <label className="field"><span className="lbl">New owner</span><select className="in" required value={transferTarget} onChange={(event) => setTransferTarget(event.target.value)}><option value="">Select verified administrator</option>{team.filter((member) => member.user_id !== user.id && member.email_verified && member.mfa_verified && member.preset !== "owner").map((member) => <option key={member.user_id} value={member.user_id}>{member.display_name || member.email} · {member.email}</option>)}</select></label>
                <label className="field"><span className="lbl">Previous owner position</span><select className="in" required value={previousOwnerTier} onChange={(event) => setPreviousOwnerTier(event.target.value)}><option value="">Select non-owner tier</option>{tiers.filter((tier) => tier.preset !== "owner").map((tier) => <option key={tier.id} value={tier.id}>{tier.name}</option>)}</select></label>
                <button className="btn" type="submit" disabled={busyId === "transfer" || !transferTarget || !previousOwnerTier}>{busyId === "transfer" ? "Transferring…" : "Transfer ownership"}</button>
              </form>
            </section>}

            {tab === "settings" && <section className="admin-panel admin-settings-card">
              <div className="admin-panel-heading"><div><span className="admin-eyebrow">YOUR ADMIN WORKSPACE</span><h2>Settings</h2><p>These preferences affect only this administrator dashboard on this device.</p></div></div>
              <label className="admin-setting-row"><span><b>Appearance</b><small>This theme follows you across RoseHeal portals on this device.</small></span><select className="in admin-tier-select" value={theme} onChange={(event) => updatePreference("carelink.admin.theme", event.target.value)}><option value="light">Light</option><option value="dark">Dark</option></select></label>
              <ToggleRow className="admin-setting-row" label="Compact dashboard" description="Use tighter spacing for overview panels and metrics." checked={compact} onChange={(value) => updatePreference("carelink.admin.compact", String(value))} />
              <ToggleRow className="admin-setting-row" label="Show medicine prices" description="Show catalogue prices beside medicines in doctor prescriptions. Off displays --." checked={showMedicinePrices} onChange={(value) => { localStorage.setItem("roseheal.showMedicinePrices", String(value)); setShowMedicinePrices(value); }} />
              <div className="admin-setting-row"><span><b>Access protection</b><small>Administrator privileges are rechecked every 30 seconds and on return to this tab.</small></span><span className="tier-chip tier-reviewer">Enabled</span></div>
              <ToggleRow className="admin-setting-row" label="Email notifications" description="Receive generic workflow notifications by email." checked={notificationPreferences.email_enabled} disabled={notificationBusy} onChange={(value) => updateNotificationPreference("email", value)} />
              <ToggleRow className="admin-setting-row" label="Browser push notifications" description="Requires browser permission and RoseHeal push setup." checked={notificationPreferences.push_enabled} disabled={notificationBusy} onChange={(value) => updateNotificationPreference("push", value)} />
              {notificationError && <p className="admin-alert" role="alert">{notificationError}</p>}
            </section>}
          </div>
        </main>
      </div>
    </div>
  );
}
