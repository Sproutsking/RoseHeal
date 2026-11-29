import { useCallback, useEffect, useState } from "react";
import { AUTH } from "../data/config.js";
import { AuthIcon } from "../components/ui.jsx";
import AdminMfaGate from "./AdminMfaGate.jsx";

const PRESETS = [
  { value: "manager", label: "Manager — team and doctor review" },
  { value: "reviewer", label: "Reviewer — doctor review" },
  { value: "viewer", label: "Read-only — dashboard access" },
];
const PRESET_RANK = { owner: 4, manager: 3, reviewer: 2, viewer: 1 };
const TIER_CAPABILITIES = [
  { value: "view_dashboard", label: "View dashboard", editable: false },
  { value: "review_doctors", label: "Review doctor applications", editable: true },
  { value: "manage_team", label: "Manage administrator team", editable: true },
  { value: "manage_tiers", label: "Manage administrator tiers (CEO only)", editable: false },
];

function AdminSignIn({ client, error }) {
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [codeSent, setCodeSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [localError, setLocalError] = useState("");

  const sendCode = async (event) => {
    event.preventDefault();
    setBusy(true);
    setLocalError("");
    try {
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
        <header className="bar"><div className="brand"><span className="mark" />CareLink</div></header>
        <div className="solo"><section className="gate">
          <span className="pill lg">Restricted access</span>
          <h2 className="serif">Administrator sign in</h2>
          <p className="note">This area is available only to invited administrators. Signing in does not grant administrator access.</p>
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
    </div>
  );
}

function Metric({ label, value, detail, tone }) {
  return <article className={`admin-metric ${tone || ""}`}><span>{label}</span><strong>{value ?? "—"}</strong><small>{detail}</small></article>;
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
    <form className="admin-tier-editor" onSubmit={(event) => {
      event.preventDefault();
      onSave(tier, { name: name.trim(), preset, capabilities });
    }}>
      <div className="admin-tier-fields">
        <label className="field"><span className="lbl">Position name</span><input className="in" required minLength={2} maxLength={60} value={name} onChange={(event) => setName(event.target.value)} /></label>
        <label className="field"><span className="lbl">Rank</span><select className="in" value={preset} onChange={(event) => setPreset(event.target.value)}>{PRESETS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label>
      </div>
      <fieldset className="admin-capabilities">
        <legend>Capabilities</legend>
        {TIER_CAPABILITIES.map((item) => <label key={item.value}>
          <input type="checkbox" checked={capabilities.includes(item.value)} disabled={!item.editable} onChange={() => toggleCapability(item.value)} />
          <span>{item.label}</span>
        </label>)}
      </fieldset>
      <button className="btn line sm" type="submit" disabled={busy || name.trim().length < 2}>{busy ? "Saving…" : "Save position"}</button>
    </form>
  );
}

const ACTIVITY_LABELS = {
  tier_created: "Created an administrator tier",
  tier_updated: "Updated an administrator tier",
  team_member_added: "Added an administrator",
  team_tier_changed: "Changed an administrator tier",
  team_member_removed: "Removed administrator access",
  doctor_approved: "Completed doctor verification",
};

export default function AdminDashboard({ client, user, context: initialContext, error, onSignOut }) {
  const [context, setContext] = useState(initialContext);
  const authorized = Boolean(context?.can_view_dashboard);
  const [tab, setTab] = useState("overview");
  const [summary, setSummary] = useState(null);
  const [applications, setApplications] = useState([]);
  const [activity, setActivity] = useState([]);
  const [team, setTeam] = useState([]);
  const [tiers, setTiers] = useState([]);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState("");
  const [loadError, setLoadError] = useState("");
  const [notice, setNotice] = useState("");
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteTier, setInviteTier] = useState("");
  const [tierName, setTierName] = useState("");
  const [tierPreset, setTierPreset] = useState("reviewer");
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [adminTheme, setAdminTheme] = useState("light");
  const [compact, setCompact] = useState(false);
  const assignableTiers = tiers.filter((tier) => tier.preset !== "owner"
    && (context?.preset === "owner" || PRESET_RANK[tier.preset] < PRESET_RANK[context?.preset]));

  useEffect(() => {
    setContext(initialContext);
  }, [initialContext]);

  useEffect(() => {
    try {
      const savedTheme = window.localStorage.getItem("carelink.admin.theme");
      const savedDensity = window.localStorage.getItem("carelink.admin.compact");
      if (savedTheme === "light" || savedTheme === "dark") setAdminTheme(savedTheme);
      setCompact(savedDensity === "true");
    } catch (caught) {
      setLoadError(caught.message || "Could not load administrator preferences.");
    }
  }, []);

  const updatePreference = (key, value) => {
    try {
      window.localStorage.setItem(key, value);
      if (key === "carelink.admin.theme") setAdminTheme(value);
      if (key === "carelink.admin.compact") setCompact(value === "true");
      setNotice("Administrator preferences saved on this device.");
    } catch (caught) {
      setLoadError(caught.message || "Could not save this preference.");
    }
  };

  const verifyCurrentAccess = useCallback(async () => {
    if (!user) return;
    try {
      const { data: currentContext, error: contextError } = await client.rpc("admin_get_context");
      if (contextError) {
        setLoadError(contextError.message);
        return;
      }
      if (currentContext?.mfa_required) {
        setContext(currentContext);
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
      setContext(currentContext);
    } catch (caught) {
      setLoadError(caught.message || "Could not verify administrator access.");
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
    setLoading(true);
    setLoadError("");
    try {
      const tasks = [
        client.rpc("admin_dashboard_summary"),
        client.rpc("admin_recent_activity"),
        context.can_review_doctors
          ? client.from("profiles").select("id, display_name, contact_email, license_number, created_at").eq("role", "doctor").eq("verification_status", "pending").order("created_at", { ascending: true })
          : Promise.resolve({ data: [], error: null }),
        context.can_manage_team
          ? client.rpc("admin_list_team")
          : Promise.resolve({ data: [], error: null }),
        context.can_manage_team
          ? client.rpc("admin_list_tiers")
          : Promise.resolve({ data: [], error: null }),
      ];
      const [summaryResult, activityResult, applicationsResult, teamResult, tiersResult] = await Promise.all(tasks);
      const errorResult = [summaryResult, activityResult, applicationsResult, teamResult, tiersResult].find((result) => result.error);
      if (errorResult) throw errorResult.error;
      setSummary(summaryResult.data);
      setActivity(activityResult.data || []);
      setApplications(applicationsResult.data || []);
      setTeam(teamResult.data || []);
      setTiers(tiersResult.data || []);
      const availableTiers = (tiersResult.data || []).filter((tier) => context.preset === "owner"
        || PRESET_RANK[tier.preset] < PRESET_RANK[context.preset]);
      setInviteTier((current) => availableTiers.some((tier) => tier.id === current)
        ? current
        : availableTiers[0]?.id || "");
    } catch (caught) {
      setLoadError(caught.message || "Could not load administrator dashboard data.");
    } finally {
      setLoading(false);
    }
  }, [authorized, client, context]);

  const acceptVerifiedContext = (verifiedContext) => {
    setContext(verifiedContext);
    setLoadError("");
  };

  useEffect(() => {
    loadData();
  }, [loadData]);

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
      setNotice("Doctor verification completed. Access will unlock for that account.");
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
      const { error: inviteError } = await client.functions.invoke("admin-invite", {
        body: { email: inviteEmail.trim(), tierId: inviteTier },
      });
      if (inviteError) throw inviteError;
      setInviteEmail("");
      setNotice(`Administrator invitation sent to ${inviteEmail.trim()}.`);
      await loadData();
    } catch (caught) {
      setLoadError(caught.message || "Administrator invitation failed.");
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
        p_preset: values.preset,
        p_capabilities: values.capabilities,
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
      await loadData();
      setNotice(`Administrator tier updated for ${member.email}.`);
    } catch (caught) {
      setLoadError(caught.message || "Could not update this administrator tier.");
    } finally {
      setBusyId("");
    }
  };

  if (user && context?.mfa_required) {
    return <AdminMfaGate
      client={client}
      onVerified={acceptVerifiedContext}
      onSignOut={onSignOut}
      externalError={error}
    />;
  }

  if (!user || !authorized) {
    return (
      <div className="cl" data-theme="light">
        {user
          ? <div className="entry admin-entry"><div className="wrap"><div className="solo"><section className="gate">
            <span className="pill lg">Restricted access</span><h2 className="serif">Not an administrator</h2>
            <p className="note">This account has no administrator tier. Portal links and team invitations never grant administrator access on their own.</p>
            <button className="btn line" style={{ marginTop: 20 }} onClick={onSignOut}>Sign out</button>
            {error && <p role="alert" className="st warn">{error}</p>}
          </section></div></div></div>
          : <AdminSignIn client={client} error={error} />}
      </div>
    );
  }

  return (
    <div className={`cl admin-app${compact ? " compact" : ""}`} data-theme={adminTheme}>
      <div className="admin-layout">
        <aside className="admin-sidebar">
          <div className="brandwrap"><span className="mark" /><span>CareLink</span></div>
          <span className="admin-sidebar-label">ADMINISTRATION</span>
          <nav className="admin-nav" aria-label="Administrator sections">
            {["overview", ...(context.can_review_doctors ? ["applications"] : []), ...(context.can_manage_team ? ["team"] : []), "profile", "settings"].map((item) => (
              <button key={item} className={tab === item ? "active" : ""} onClick={() => setTab(item)}>
                <span className="admin-nav-dot" />{item === "overview" ? "Overview" : item === "applications" ? "Doctor applications" : item === "team" ? "Team & access" : item === "profile" ? "My profile" : "Settings"}
                {item === "applications" && summary?.pending_doctors > 0 && <em>{summary.pending_doctors}</em>}
              </button>
            ))}
          </nav>
          <div className="admin-sidebar-bottom">
            <span>{user.email}</span>
            <button className="btn line" onClick={onSignOut}>Sign out</button>
          </div>
        </aside>

        <main className="admin-main">
          <header className="admin-topbar">
            <div><span className="admin-eyebrow">CAREFULLY GOVERNED ACCESS</span><h1>{tab === "overview" ? "Executive overview" : tab === "applications" ? "Doctor applications" : tab === "team" ? "Team & access" : tab === "profile" ? "My profile" : tab === "settings" ? "Settings" : "Administrator"}</h1></div>
            <div className="admin-profile-menu">
              <button className="admin-identity" aria-haspopup="menu" aria-expanded={profileMenuOpen} onClick={() => setProfileMenuOpen((open) => !open)}><span className="admin-avatar">{user.email?.slice(0, 1).toUpperCase()}</span><div><b>{context.tier_name}</b><small>{user.email}</small></div></button>
              {profileMenuOpen && <><button className="admin-menu-overlay" aria-label="Close profile menu" onClick={() => setProfileMenuOpen(false)} /><div className="admin-profile-dropdown" role="menu"><div className="admin-profile-summary"><b>{user.email}</b><small>{context.tier_name}</small></div><a role="menuitem" href="/doctors">Doctor portal</a><a role="menuitem" href="/partners?role=lab">Fastgate Laboratory</a><a role="menuitem" href="/partners?role=pharmacy">Albany Pharmacy</a><button role="menuitem" onClick={() => { setTab("overview"); setProfileMenuOpen(false); }}>Admin dashboard</button><button role="menuitem" onClick={() => { setTab("profile"); setProfileMenuOpen(false); }}>My profile</button><button role="menuitem" onClick={() => { setTab("settings"); setProfileMenuOpen(false); }}>Settings</button><button role="menuitem" onClick={() => { setProfileMenuOpen(false); onSignOut(); }}>Sign out</button></div></>}
            </div>
          </header>

          <div className="admin-content">
            {error && <p role="alert" className="admin-alert">{error}</p>}
            {loadError && <p role="alert" className="admin-alert">{loadError}</p>}
            {notice && <p role="status" className="admin-notice">{notice}</p>}
            {tab === "overview" && <>
              <section className="admin-welcome"><div><span className="admin-eyebrow">CARELINK CONTROL CENTER</span><h2>Good day, {context.tier_name}</h2><p>Monitor access, verification and partner readiness from one secure workspace.</p></div><button className="btn line" disabled={loading} onClick={loadData}>{loading ? "Refreshing…" : "Refresh dashboard"}</button></section>
              <div className="admin-metrics">
                <Metric label="Awaiting doctor review" value={summary?.pending_doctors} detail="Applications that need action" tone="amber" />
                <Metric label="Verified doctors" value={summary?.active_doctors} detail="Approved clinical accounts" tone="violet" />
                <Metric label="Active partner sites" value={summary?.active_partners} detail="Laboratory and pharmacy organizations" tone="teal" />
                <Metric label="Suspended accounts" value={summary?.suspended_accounts} detail="Accounts blocked from access" tone="rose" />
                <Metric label="Administrator team" value={summary?.admin_team} detail="Privileged accounts" tone="slate" />
                <Metric label="Patient pathways" value={summary?.total_cases} detail="Total cases in the system" tone="violet" />
                <Metric label="Lab requests" value={summary?.lab_requests} detail="Diagnostic workflows" tone="teal" />
                <Metric label="Prescriptions" value={summary?.prescriptions} detail="Medication workflows" tone="amber" />
              </div>
              <section className="admin-panel">
                <div className="admin-panel-heading"><div><span className="admin-eyebrow">ACCESS CONTROL</span><h2>Your administrator tier</h2></div><span className={`tier-chip tier-${context.preset}`}>{context.tier_name}</span></div>
                <p>{context.can_manage_tiers ? "Full access to dashboard, application review, administrator team and tier management." : context.can_manage_team ? "Dashboard access, doctor verification and administrator team management." : context.can_review_doctors ? "Dashboard access and doctor application review." : "Read-only access to dashboard summaries."}</p>
              </section>
              <section className="admin-panel">
                <div className="admin-panel-heading"><div><span className="admin-eyebrow">AUDIT TRAIL</span><h2>Recent administrator activity</h2></div></div>
                {activity.map((item) => <div className="admin-activity-row" key={item.id}><span className="admin-activity-mark" /><div><b>{ACTIVITY_LABELS[item.action] || "Administrator activity"}</b><small>{item.actor_email || "System administrator"}{item.subject_email ? ` · ${item.subject_email}` : ""}{item.details?.tier_preset ? ` · ${item.details.tier_preset} tier` : ""}</small></div><time>{new Date(item.created_at).toLocaleString()}</time></div>)}
                {!activity.length && <p className="admin-muted">No administrative actions have been recorded yet.</p>}
              </section>
              <section className="admin-panel">
                <div className="admin-panel-heading"><div><span className="admin-eyebrow">PARTNER NETWORK</span><h2>Organization readiness</h2><p>Only status and organization names are shown here; patient information is not exposed.</p></div></div>
                {(summary?.partner_sites || []).map((partner) => <div className="admin-partner-row" key={partner.name}><div><b>{partner.name}</b><small>{partner.role === "lab" ? "Diagnostic laboratory" : "Pharmacy"}</small></div><span className={`tier-chip ${partner.active ? "tier-reviewer" : "tier-viewer"}`}>{partner.active ? "Active" : "Inactive"}</span></div>)}
              </section>
              {context.can_review_doctors && <section className="admin-panel"><div className="admin-panel-heading"><div><span className="admin-eyebrow">REVIEW QUEUE</span><h2>Applications needing attention</h2></div><button className="lnk" onClick={() => setTab("applications")}>View queue</button></div>
                {applications.slice(0, 3).map((application) => <div className="admin-compact-row" key={application.id}><div><b>{application.display_name || "Doctor applicant"}</b><small>{application.contact_email} · MDCN {application.license_number}</small></div><button className="btn sm" disabled={Boolean(busyId)} onClick={() => approve(application.id)}>Approve</button></div>)}
                {!applications.length && <p className="admin-muted">No doctor applications are waiting for review.</p>}
              </section>}
            </>}

            {tab === "applications" && context.can_review_doctors && <section className="admin-panel">
              <div className="admin-panel-heading"><div><span className="admin-eyebrow">MANUAL VERIFICATION</span><h2>Pending doctor applications</h2><p>Independently verify registration before granting workspace access.</p></div><button className="btn line" disabled={loading} onClick={loadData}>Refresh</button></div>
              {loading ? <p className="admin-muted">Loading applications…</p> : applications.length === 0
                ? <div className="admin-empty"><strong>All caught up</strong><span>There are no doctor applications waiting for review.</span></div>
                : applications.map((application) => <article className="admin-application" key={application.id}>
                  <div className="admin-application-info">
                    <strong>{application.display_name || "Doctor applicant"}</strong>
                    <span>{application.contact_email || "No email provided"}</span>
                    <span>MDCN registration: <b>{application.license_number}</b></span>
                    <small>Submitted {new Date(application.created_at).toLocaleDateString()}</small>
                  </div>
                  <button className="btn sm" disabled={Boolean(busyId)} onClick={() => approve(application.id)}>{busyId === application.id ? "Updating…" : "Verification completed"}</button>
                </article>)}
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
                <div className="admin-tier-list">{tiers.map((tier) => tier.preset === "owner"
                  ? <div className="admin-tier-row" key={tier.id}><div><b>{tier.name}</b><small>Protected top position · all CEO capabilities</small></div><span className={`tier-chip tier-${tier.preset}`}>{tier.preset}</span></div>
                  : <TierEditor key={tier.id} tier={tier} busy={busyId === tier.id} onSave={updateTier} />)}</div>
              </section>}
              <section className="admin-panel">
                <div className="admin-panel-heading"><div><span className="admin-eyebrow">CURRENT ADMINS</span><h2>Administrator team</h2></div><button className="btn line" disabled={loading} onClick={loadData}>Refresh</button></div>
                {team.map((member) => {
                  const canManageMember = member.user_id !== user.id
                    && (context.preset === "owner" || PRESET_RANK[member.preset] < PRESET_RANK[context.preset]);
                  return <div className="admin-team-row" key={member.user_id}><div className="admin-avatar">{member.email?.slice(0, 1).toUpperCase()}</div><div className="admin-team-person"><b>{member.email}</b><small>{member.email_verified ? "Invitation accepted" : "Invitation pending"} · Added {new Date(member.created_at).toLocaleDateString()}</small></div>{canManageMember ? <select className="in admin-tier-select" aria-label={`Tier for ${member.email}`} disabled={Boolean(busyId)} value={member.tier_id} onChange={(event) => assignMemberTier(member, event.target.value)}>{assignableTiers.map((tier) => <option key={tier.id} value={tier.id}>{tier.name}</option>)}</select> : <span className={`tier-chip tier-${member.preset}`}>{member.tier_name}</span>}{canManageMember && <button className="admin-remove" disabled={Boolean(busyId)} onClick={() => removeMember(member)}>Remove</button>}</div>;
                })}
                {!team.length && <p className="admin-muted">No additional administrators have been added.</p>}
              </section>
            </>}

            {tab === "profile" && <section className="admin-panel admin-profile-card">
              <div className="admin-panel-heading"><div><span className="admin-eyebrow">ADMINISTRATOR ACCOUNT</span><h2>My profile</h2><p>This dedicated account is separate from all doctor, laboratory and pharmacy accounts.</p></div></div>
              <div className="admin-profile-details">
                <div><span>Account email</span><b>{user.email || "Email unavailable"}</b></div>
                <div><span>Administrator tier</span><b>{context.tier_name}</b></div>
                <div><span>Permission preset</span><b>{context.preset}</b></div>
                <div><span>Sign-in method</span><b>{user.app_metadata?.provider || "Email verification"}</b></div>
                <div><span>Last sign in</span><b>{user.last_sign_in_at ? new Date(user.last_sign_in_at).toLocaleString() : "Current session"}</b></div>
                <div><span>Account ID</span><code>{user.id}</code></div>
              </div>
            </section>}

            {tab === "settings" && <section className="admin-panel admin-settings-card">
              <div className="admin-panel-heading"><div><span className="admin-eyebrow">YOUR ADMIN WORKSPACE</span><h2>Settings</h2><p>These preferences affect only this administrator dashboard on this device.</p></div></div>
              <label className="admin-setting-row"><span><b>Appearance</b><small>Choose the dashboard color theme.</small></span><select className="in admin-tier-select" value={adminTheme} onChange={(event) => updatePreference("carelink.admin.theme", event.target.value)}><option value="light">Light</option><option value="dark">Dark</option></select></label>
              <label className="admin-setting-row"><span><b>Compact dashboard</b><small>Use tighter spacing for overview panels and metrics.</small></span><input type="checkbox" checked={compact} onChange={(event) => updatePreference("carelink.admin.compact", String(event.target.checked))} /></label>
              <div className="admin-setting-row"><span><b>Access protection</b><small>Administrator privileges are rechecked every 30 seconds and on return to this tab.</small></span><span className="tier-chip tier-reviewer">Enabled</span></div>
            </section>}
          </div>
        </main>
      </div>
    </div>
  );
}
