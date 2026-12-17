import { useCallback, useEffect, useRef, useState } from "react";
import { ROLES } from "./data/config.js";
import { loadWorkspace, persistAction } from "./data/workspace.js";
import { Profile, Shell } from "./components/Shell.jsx";
import AuthFlow from "./features/AuthFlow.jsx";
import MfaChallenge from "./features/MfaChallenge.jsx";
import AdminDashboard from "./features/AdminDashboard.jsx";
import PublicLanding from "./features/PublicLanding.jsx";
import Doctor from "./features/Doctor.jsx";
import DoctorDashboard from "./features/DoctorDashboard.jsx";
import DoctorWallet from "./features/DoctorWallet.jsx";
import Lab from "./features/Lab.jsx";
import Pharmacy from "./features/Pharmacy.jsx";
import { authReturnPathForRole, clearAuthReturnPath, rememberAuthReturnPath } from "./lib/authRedirect.js";
import { shouldReloadAccount } from "./lib/authSession.js";
import { profileRequiresAuthenticator } from "./lib/securityPolicy.js";
import { getSupabaseClient } from "./lib/supabase.js";
import { Icon, ThemeToggle } from "./components/ui.jsx";

const getErrorMessage = (error) => error?.message || "Something went wrong. Please try again.";
const isExpiredJwtError = (error) => /jwt expired|token is expired|expired token/i.test(error?.message || "");
const EMPTY_WORKSPACE = { orders: [], rx: [], stock: [], catalogue: [], patients: [] };
const SCREENS = { doctor: Doctor, lab: Lab, pharmacy: Pharmacy };
const ENTRY_ROLES = {
  "/doctors": ["doctor"],
  "/partners": ["lab", "pharmacy"],
};
const APP_PATHS = new Set(["/", "/doctors", "/partners", "/admin"]);

function Notice({ title, children, onSignOut, onCheck, checking, error, theme, setTheme }) {
  return (
    <div className="cl" data-theme={theme}><div className="entry"><div className="wrap">
      <header className="bar"><div className="brand"><span className="mark" />RoseHeal</div>{setTheme && <ThemeToggle theme={theme} setTheme={setTheme} />}</header>
      <div className="solo"><section className="gate">
        <span className="pill lg"><span className="live-dot" />Account status</span>
        <h2 className="serif">{title}</h2>
        <p className="sub">{children}</p>
        {error && <p className="st warn" role="alert">{error}</p>}
        {onCheck && <button className="btn wide" style={{ marginTop: 16 }} disabled={checking} onClick={onCheck}>{checking ? "Checking…" : "Check access status"}</button>}
        {onSignOut && <button className="btn signout-button" style={{ marginTop: 20 }} onClick={onSignOut}><Icon n="logout" s={18} />Sign out</button>}
      </section></div>
    </div></div></div>
  );
}

function WorkspaceLoading() {
  return (
    <section className="workspace-skeleton" role="status" aria-label="Loading workspace data">
      <span className="eyebrow">SECURE WORKSPACE</span>
      <div className="workspace-skeleton-hero" />
      <div className="workspace-skeleton-metrics"><i /><i /><i /></div>
      <div className="workspace-skeleton-list"><i /><i /><i /></div>
      <span className="sr-only">Your workspace is opening. Patient data will appear shortly.</span>
    </section>
  );
}

function PortalAccessNotice({ accountRole, route, email, theme, setTheme, onSwitchAccount, error }) {
  const accountLabel = accountRole === "admin"
    ? "Administrator"
    : `${ROLES.find((item) => item.key === accountRole)?.name || "RoseHeal"} account`;
  const portalLabel = route === "/admin" ? "administrator"
    : route === "/partners" ? "partner"
      : "doctor";

  return (
    <div className="cl" data-theme={theme}>
      <div className="entry"><div className="wrap">
        <header className="bar"><div className="brand"><span className="mark" />RoseHeal</div><ThemeToggle theme={theme} setTheme={setTheme} /></header>
        <div className="solo"><section className="gate">
          <span className="pill lg">Separate portal access</span>
          <h2 className="serif">You’re signed in to a different portal</h2>
          <p className="sub">{email} is signed in as {accountLabel}, which is not authorized for this {portalLabel} portal.</p>
          {error && <p className="st warn" role="alert">{error}</p>}
          <button className="btn wide signout-button" style={{ marginTop: 22 }} onClick={onSwitchAccount}><Icon n="logout" s={18} />Sign out and switch account</button>
        </section></div>
      </div></div>
    </div>
  );
}

function VerificationPending({ email, error, checking, onCheck, onSignOut, theme, setTheme }) {
  return (
    <div className="cl" data-theme={theme}>
      <div className="entry"><div className="wrap">
        <header className="bar"><div className="brand"><span className="mark" />RoseHeal</div><ThemeToggle theme={theme} setTheme={setTheme} /></header>
        <div className="solo"><section className="gate" role="status" aria-live="polite">
          <span className="pill lg"><span className="live-dot" />Manual review</span>
          <h2 className="serif">Thank you for registering</h2>
          <p className="sub">Your doctor application is received. Your signed-in session will stay here while we review your registration. After approval, you can enter your workspace and optionally enable an authenticator from Profile settings.</p>
          <p className="note" style={{ marginTop: 16 }}>{email}</p>
          {error && <p role="alert" className="st warn">{error}</p>}
          <button className="btn wide" style={{ marginTop: 20 }} disabled={checking} onClick={onCheck}>{checking ? "Checking…" : "Check verification status"}</button>
          <button className="btn wide signout-button" style={{ marginTop: 10 }} onClick={onSignOut}><Icon n="logout" s={18} />Sign out</button>
        </section></div>
      </div></div>
    </div>
  );
}

function DoctorPendingWorkspace({
  name,
  email,
  licenseNumber,
  licenseValue,
  onLicenseChange,
  onSubmitLicense,
  error,
  checking,
  onCheck,
  onSignOut,
  theme,
  setTheme,
}) {
  return (
    <div className="cl" data-theme={theme}>
      <div className="entry"><div className="wrap">
        <header className="bar">
          <div className="brand"><span className="mark" />RoseHeal</div>
          <div className="doctor-pending-header">
            <ThemeToggle theme={theme} setTheme={setTheme} />
            <button className="btn signout-button" onClick={onSignOut}><Icon n="logout" s={18} />Sign out</button>
          </div>
        </header>
        <main className="doctor-pending-layout">
          <section className="doctor-pending-card">
            <span className="pill lg"><span className="live-dot" />Limited workspace</span>
            <h1 className="serif">Welcome, {name}</h1>
            <p className="sub">Your doctor account is ready. Verification is optional to begin, and you can complete it whenever you’re ready.</p>
            <div className="doctor-pending-status">
              <span className="doctor-pending-status-icon"><Icon n="shield" s={20} /></span>
              <div><b>Verification pending</b><span>{email}</span></div>
              <button className="btn line sm" disabled={checking} onClick={onCheck}>{checking ? "Checking…" : "Refresh"}</button>
            </div>
            <div className="doctor-pending-locked">
              <span className="eyebrow">UNTIL APPROVAL</span>
              <h2>Patient records and clinical tools stay locked</h2>
              <p>This keeps patient information protected while your professional registration is reviewed. Your full doctor workspace unlocks after approval.</p>
            </div>
            <div className="doctor-pending-license">
              <span className="eyebrow">{licenseNumber ? "REGISTRATION SUBMITTED" : "COMPLETE VERIFICATION WHEN READY"}</span>
              <h2>{licenseNumber ? "Your application is under review" : "Submit your MDCN number"}</h2>
              {licenseNumber ? (
                <p className="doctor-pending-submitted">MDCN {licenseNumber}</p>
              ) : (
                <>
                  <p className="muted">Submitting it lets the Admin team verify your application. Skipping remains an option; you can stay here until you’re ready.</p>
                  <form className="doctor-pending-form" onSubmit={onSubmitLicense}>
                    <label className="field">
                      <span className="lbl">MDCN registration number</span>
                      <input className="in" autoComplete="off" value={licenseValue} onChange={(event) => onLicenseChange(event.target.value)} placeholder="Enter your registration number" />
                    </label>
                    {error && <p className="attachment-error" role="alert">{error}</p>}
                    <button className="btn" type="submit" disabled={checking || !licenseValue.trim()}>{checking ? "Submitting…" : "Submit for manual verification"}</button>
                  </form>
                </>
              )}
            </div>
            {error && licenseNumber && <p className="attachment-error" role="alert">{error}</p>}
            <p className="doctor-pending-footnote">We’ll notify you as soon as your application is approved.</p>
          </section>
        </main>
      </div></div>
    </div>
  );
}

export default function App() {
  const path = window.location.pathname.replace(/\/+$/, "") || "/";
  const [currentPath, setCurrentPath] = useState(path);
  const isAdminRoute = currentPath === "/admin";
  const isDoctorEntry = currentPath === "/doctors";
  const isKnownPath = APP_PATHS.has(currentPath);
  const [role, setRole] = useState(() => {
    const queryRole = new URLSearchParams(window.location.search).get("role");
    if (ENTRY_ROLES[currentPath]?.includes(queryRole)) return queryRole;
    const requestedRole = sessionStorage.getItem("carelink.requested_role");
    if (ENTRY_ROLES[currentPath]?.includes(requestedRole)) return requestedRole;
    return currentPath === "/doctors" ? "doctor" : null;
  });
  const [step, setStep] = useState(() => (
    currentPath === "/partners"
    && ["lab", "pharmacy"].includes(new URLSearchParams(window.location.search).get("role"))
      ? "auth"
      : "role"
  ));
  const scope = isAdminRoute ? "admin" : role || (isDoctorEntry ? "doctor" : null);
  const client = scope ? getSupabaseClient(scope) : null;
  const allowedRoles = ENTRY_ROLES[currentPath]
    ? ROLES.filter((item) => ENTRY_ROLES[currentPath].includes(item.key))
    : [];
  const [theme, setTheme] = useState(() => {
    try {
      if (currentPath === "/") {
        return window.localStorage.getItem("carelink.public.theme") === "light" ? "light" : "dark";
      }
      const saved = window.localStorage.getItem("carelink.theme") || window.localStorage.getItem("carelink.admin.theme");
      return saved === "dark" ? "dark" : "light";
    } catch {
      return currentPath === "/" ? "dark" : "light";
    }
  });
  const [id, setId] = useState("");
  const [doctorReferralCode] = useState(() => new URLSearchParams(window.location.search).get("ref"));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(Boolean(client));
  const [sessionUser, setSessionUser] = useState(null);
  const [profile, setProfile] = useState(null);
  const [adminContext, setAdminContext] = useState(null);
  const [wrongPortal, setWrongPortal] = useState(null);
  const [partnerAccountProvisioning, setPartnerAccountProvisioning] = useState(false);
  const [workspace, setWorkspace] = useState(EMPTY_WORKSPACE);
  const [workspaceLoading, setWorkspaceLoading] = useState(false);
  const [workspaceError, setWorkspaceError] = useState("");
  const [badges, setBadges] = useState({});
  const [sec, setSec] = useState("home");
  const [pendingError, setPendingError] = useState("");
  const [pendingChecking, setPendingChecking] = useState(false);
  const workspaceRefreshTimer = useRef(null);
  const workspaceRequestRef = useRef(0);
  const lastForegroundRefreshRef = useRef(0);
  const sessionUserRef = useRef(null);

  useEffect(() => {
    const handlePopState = () => setCurrentPath(window.location.pathname.replace(/\/+$/, "") || "/");
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  useEffect(() => {
    if (currentPath === "/lab" || currentPath === "/pharmacy") {
      window.location.replace("/partners");
    }
  }, [currentPath]);

  useEffect(() => {
    try {
      window.localStorage.setItem(currentPath === "/" ? "carelink.public.theme" : "carelink.theme", theme);
    } catch {
      setError("Theme preference could not be saved on this device.");
    }
  }, [currentPath, theme]);

  useEffect(() => {
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", theme === "dark" ? "#000000" : "#f5f5fb");
  }, [theme]);

  const loadAccount = useCallback(async (authUser) => {
    workspaceRequestRef.current += 1;
    if (!authUser) {
      sessionUserRef.current = null;
      setSessionUser(null);
      setProfile(null);
      setAdminContext(null);
      setWrongPortal(false);
      setPartnerAccountProvisioning(false);
      setWorkspace(EMPTY_WORKSPACE);
      setLoading(false);
      return;
    }

    const existingSession = sessionUserRef.current?.id === authUser.id;
    if (!existingSession) setLoading(true);
    sessionUserRef.current = authUser;
    setError("");
    setWrongPortal(null);
    setPartnerAccountProvisioning(false);
    try {
      clearAuthReturnPath();
      if (isAdminRoute) {
        let { data: context, error: contextError } = await client.rpc("admin_get_context");
        if (contextError && isExpiredJwtError(contextError)) {
          const { data: refreshed, error: refreshError } = await client.auth.refreshSession();
          if (refreshError || !refreshed.session) {
            await client.auth.signOut({ scope: "local" });
            throw new Error("Your administrator session expired. Please sign in again.");
          }
          ({ data: context, error: contextError } = await client.rpc("admin_get_context"));
        }
        if (contextError && isExpiredJwtError(contextError)) {
          await client.auth.signOut({ scope: "local" });
          throw new Error("Your administrator session expired. Please sign in again.");
        }
        if (contextError) throw contextError;
        const { data: assurance, error: assuranceError } = context
          ? await client.auth.mfa.getAuthenticatorAssuranceLevel()
          : { data: null, error: null };
        if (assuranceError) throw assuranceError;
        const adminAccess = context
          ? { ...context, mfa_required: assurance?.currentLevel !== "aal2" }
          : null;
        setSessionUser(authUser);
        setProfile(null);
        setAdminContext(adminAccess);
        if (adminAccess) {
          setWrongPortal(null);
        } else {
          const { data: availablePortals, error: portalsError } = await client.rpc("my_available_portals");
          if (portalsError) throw portalsError;
          setWrongPortal(availablePortals?.[0]?.portal_key || null);
        }
        setError(adminAccess ? "" : "This account is not authorized to use the administrator dashboard.");
        return;
      }

      const { data: currentProfile, error: profileError } = await client.rpc("my_portal_profile", {
        p_role: role,
      });
      if (profileError) throw profileError;

      if (!currentProfile) {
        if (role !== "doctor" || !isDoctorEntry) {
          setSessionUser(authUser);
          setProfile(null);
          setRole(role);
          setPartnerAccountProvisioning(true);
          setStep("auth");
          setError("");
          return;
        }
        setSessionUser(authUser);
        setProfile(null);
        setRole("doctor");
        setStep("id");
        setError("");
        return;
      }

      sessionStorage.removeItem("carelink.requested_role");
      sessionStorage.removeItem("carelink.doctor_license");
      setWrongPortal(null);
      setPartnerAccountProvisioning(false);
      setSessionUser(authUser);
      setProfile(currentProfile);
      setRole(currentProfile.role);
      setError("");
      setPendingError("");
      setWorkspaceLoading(currentProfile.verification_status === "active");
      if (currentProfile.verification_status === "pending") {
        setStep("pending");
      } else if (profileRequiresAuthenticator(currentProfile)) {
        const { data: assurance, error: assuranceError } = await client.auth.mfa.getAuthenticatorAssuranceLevel();
        if (assuranceError) throw assuranceError;
        setStep(assurance.currentLevel === "aal2" ? "account" : "mfa");
      } else {
        setStep("account");
      }
    } catch (caught) {
      sessionUserRef.current = null;
      setSessionUser(null);
      setProfile(null);
      setAdminContext(null);
      setWrongPortal(false);
      setPartnerAccountProvisioning(false);
      setError(getErrorMessage(caught));
      setStep("role");
    } finally {
      setLoading(false);
    }
  }, [client, currentPath, isAdminRoute, isDoctorEntry, role]);

  useEffect(() => {
    if (!isKnownPath) return undefined;
    if (!client) {
      setLoading(false);
      return undefined;
    }
    setLoading(true);
    let active = true;
    const { data: listener } = client.auth.onAuthStateChange((event, session) => {
      if (!shouldReloadAccount(event, sessionUserRef.current?.id, session?.user?.id)) return;
      window.setTimeout(() => {
        if (active) loadAccount(session?.user ?? null).catch((caught) => {
          setError(getErrorMessage(caught));
          setLoading(false);
        });
      }, 0);
    });
    return () => {
      active = false;
      listener.subscription.unsubscribe();
    };
  }, [client, isKnownPath, loadAccount]);

  const refreshWorkspace = useCallback(async (showLoading = false) => {
    if (!profile || !sessionUser || profile.verification_status !== "active") return;
    const requestId = ++workspaceRequestRef.current;
    if (showLoading) setWorkspaceLoading(true);
    try {
      if (profileRequiresAuthenticator(profile)) {
        const { data: assurance, error: assuranceError } = await client.auth.mfa.getAuthenticatorAssuranceLevel();
        if (assuranceError) throw assuranceError;
        if (assurance.currentLevel !== "aal2") {
          if (requestId === workspaceRequestRef.current) setWorkspace(EMPTY_WORKSPACE);
          return;
        }
      }
      const current = await loadWorkspace(client, profile.role, sessionUser.id, profile.organization_id);
      if (requestId === workspaceRequestRef.current) {
        setWorkspace(current);
        setWorkspaceError("");
      }
    } catch (caught) {
      if (requestId === workspaceRequestRef.current) setWorkspaceError(getErrorMessage(caught));
    } finally {
      if (requestId === workspaceRequestRef.current) setWorkspaceLoading(false);
    }
  }, [client, profile, role, sessionUser]);

  const scheduleWorkspaceRefresh = useCallback((delay = 180) => {
    window.clearTimeout(workspaceRefreshTimer.current);
    workspaceRefreshTimer.current = window.setTimeout(() => {
      workspaceRefreshTimer.current = null;
      refreshWorkspace();
    }, delay);
  }, [refreshWorkspace]);

  useEffect(() => () => window.clearTimeout(workspaceRefreshTimer.current), []);

  useEffect(() => {
    refreshWorkspace(true);
  }, [refreshWorkspace]);

  useEffect(() => {
    if (!client || !profile || !sessionUser || profile.verification_status !== "active") return undefined;
    let active = true;
    const tables = profile.role === "doctor"
      ? ["cases", "doctor_patients", "lab_requests", "lab_results", "prescriptions", "prescription_items", "messages", "attachments", "lab_catalogue", "partner_conversations", "partner_messages"]
      : profile.role === "lab"
        ? ["cases", "lab_requests", "lab_results", "attachments", "lab_catalogue", "partner_conversations", "partner_messages"]
        : ["prescriptions", "prescription_items", "messages", "attachments", "pharmacy_stock", "partner_conversations", "partner_messages"];
    const channel = client.channel(`workspace:${sessionUser.id}`);
    for (const table of tables) {
      channel.on("postgres_changes", { event: "*", schema: "public", table }, () => {
        if (active) scheduleWorkspaceRefresh();
      });
    }
    channel.subscribe((status) => {
      if (active && (status === "CHANNEL_ERROR" || status === "TIMED_OUT")) {
        setWorkspaceError("Live updates are unavailable. Reload the workspace to check for changes.");
      }
    });
    return () => {
      active = false;
      window.clearTimeout(workspaceRefreshTimer.current);
      workspaceRefreshTimer.current = null;
      client.removeChannel(channel);
    };
  }, [client, profile, refreshWorkspace, scheduleWorkspaceRefresh, sessionUser]);

  useEffect(() => {
    if (!client || !profile || !sessionUser) return undefined;
    const channel = client.channel(`account-access:${sessionUser.id}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "portal_memberships", filter: `user_id=eq.${sessionUser.id}` }, () => {
        loadAccount(sessionUser);
      })
      .subscribe((status) => {
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          setWorkspaceError("Live access updates are unavailable. Reload your workspace to recheck access.");
        }
      });
    return () => { client.removeChannel(channel); };
  }, [client, loadAccount, profile, sessionUser]);

  useEffect(() => {
    if (!profile || !sessionUser || profile.verification_status !== "active") return undefined;
    const refreshWhenVisible = () => {
      if (document.visibilityState !== "visible") return;
      const now = Date.now();
      if (now - lastForegroundRefreshRef.current < 3000) return;
      lastForegroundRefreshRef.current = now;
      refreshWorkspace();
    };
    window.addEventListener("focus", refreshWhenVisible);
    document.addEventListener("visibilitychange", refreshWhenVisible);
    return () => {
      window.removeEventListener("focus", refreshWhenVisible);
      document.removeEventListener("visibilitychange", refreshWhenVisible);
    };
  }, [profile, refreshWorkspace, sessionUser]);

  const signOut = useCallback(async (reason = "") => {
    setError(reason);
    try {
      const { error: signOutError } = await client.auth.signOut({ scope: "local" });
      if (signOutError) throw signOutError;
    } catch (caught) {
      setError(`Sign out failed: ${getErrorMessage(caught)}`);
      return;
    }
    setSessionUser(null);
    sessionUserRef.current = null;
    setProfile(null);
    setAdminContext(null);
    setWrongPortal(false);
    setPartnerAccountProvisioning(false);
    setRole(null);
    setStep("role");
    setId("");
    setWorkspace(EMPTY_WORKSPACE);
    setSec("home");
    setError(reason);
    sessionStorage.removeItem("carelink.requested_role");
    sessionStorage.removeItem("carelink.doctor_license");
  }, [client]);

  const selectRole = (item) => {
    setRole(item.key);
    setSessionUser(null);
    setProfile(null);
    setAdminContext(null);
    setWorkspace(EMPTY_WORKSPACE);
    setWrongPortal(null);
    setLoading(true);
    setError("");
    sessionStorage.setItem("carelink.requested_role", item.key);
    setStep("auth");
  };

  const submitDoctorRegistration = async (event) => {
    event.preventDefault();
    if (!sessionUser?.id || !sessionUser.email) {
      setError("Sign in with a verified email before submitting your registration.");
      return;
    }
    if (!sessionUser.email_confirmed_at && !sessionUser.confirmed_at) {
      setError("Verify your email with a one-time code before submitting your registration.");
      return;
    }
    if (!id.trim()) {
      setError("Enter your MDCN registration number.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const { error: registerError } = await client.rpc("register_doctor", {
        p_license_number: id.trim().toUpperCase(),
        p_referral_code: doctorReferralCode,
      });
      if (registerError) throw registerError;
      const { data: createdProfile, error: profileError } = await client.rpc("my_portal_profile", {
        p_role: "doctor",
      });
      if (profileError) throw profileError;
      if (!createdProfile) throw new Error("Your doctor application was submitted, but your profile could not be loaded.");
      setProfile(createdProfile);
      setRole("doctor");
      setStep("pending");
      setPendingError("");
      sessionStorage.removeItem("carelink.requested_role");
    } catch (caught) {
      setError(getErrorMessage(caught));
    } finally {
      setBusy(false);
    }
  };

  const skipDoctorRegistration = async () => {
    if (!sessionUser?.id || !sessionUser.email) {
      setError("Sign in with a verified email before continuing.");
      return;
    }
    if (!sessionUser.email_confirmed_at && !sessionUser.confirmed_at) {
      setError("Verify your email with a one-time code before continuing.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const { error: registerError } = await client.rpc("register_doctor_skip_license", {
        p_referral_code: doctorReferralCode,
      });
      if (registerError) throw registerError;
      const { data: createdProfile, error: profileError } = await client.rpc("my_portal_profile", {
        p_role: "doctor",
      });
      if (profileError) throw profileError;
      if (!createdProfile) throw new Error("Your limited workspace was created, but your profile could not be loaded.");
      setProfile(createdProfile);
      setRole("doctor");
      setStep("pending");
      setPendingError("");
      setId("");
      sessionStorage.removeItem("carelink.requested_role");
    } catch (caught) {
      setError(getErrorMessage(caught));
    } finally {
      setBusy(false);
    }
  };

  const signIn = async (provider) => {
    if (!client) return;
    setBusy(true);
    setError("");
    sessionStorage.setItem("carelink.requested_role", role);
    const providerId = provider === "Microsoft" ? "azure" : provider.toLowerCase();
    try {
      const returnPath = authReturnPathForRole(role, doctorReferralCode);
      rememberAuthReturnPath(returnPath);
      const { error: authError } = await client.auth.signInWithOAuth({
        provider: providerId,
        options: { redirectTo: `${window.location.origin}${returnPath}` },
      });
      if (authError) {
        setError(getErrorMessage(authError));
        setBusy(false);
      }
    } catch (authError) {
      setError(getErrorMessage(authError));
      setBusy(false);
    }
  };

  const signInWithPassword = async (email, password) => {
    if (!client) return;
    setBusy(true);
    setError("");
    sessionStorage.setItem("carelink.requested_role", role);
    try {
      const { error: authError } = await client.auth.signInWithPassword({ email, password });
      if (authError) {
        setError(getErrorMessage(authError));
        setBusy(false);
      }
    } catch (authError) {
      setError(getErrorMessage(authError));
      setBusy(false);
    }
  };

  const sendDoctorCode = async (email) => {
    if (!client) return false;
    setBusy(true);
    setError("");
    sessionStorage.setItem("carelink.requested_role", "doctor");
    try {
      const returnPath = authReturnPathForRole("doctor", doctorReferralCode);
      rememberAuthReturnPath(returnPath);
      const { error: sendError } = await client.auth.signInWithOtp({
        email,
        options: {
          shouldCreateUser: true,
          emailRedirectTo: `${window.location.origin}${returnPath}`,
        },
      });
      if (sendError) throw sendError;
      return true;
    } catch (caught) {
      setError(getErrorMessage(caught));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const verifyDoctorCode = async (email, token) => {
    if (!client) return;
    setBusy(true);
    setError("");
    sessionStorage.setItem("carelink.requested_role", "doctor");
    try {
      const { error: verifyError } = await client.auth.verifyOtp({
        email,
        token,
        type: "email",
      });
      if (verifyError) throw verifyError;
    } catch (caught) {
      setError(getErrorMessage(caught));
    } finally {
      setBusy(false);
    }
  };

  const refreshPendingProfile = useCallback(async () => {
    if (!sessionUser || !profile || profile.verification_status !== "pending") return;
    setPendingChecking(true);
    setPendingError("");
    try {
      const { data: freshProfile, error: profileError } = await client.rpc("my_portal_profile", {
        p_role: role,
      });
      if (profileError) throw profileError;
      if (!freshProfile) throw new Error("Portal access could not be refreshed.");
      setProfile(freshProfile);
      if (freshProfile.verification_status === "active") {
        if (profileRequiresAuthenticator(freshProfile)) {
          const { data: assurance, error: assuranceError } = await client.auth.mfa.getAuthenticatorAssuranceLevel();
          if (assuranceError) throw assuranceError;
          setStep(assurance.currentLevel === "aal2" ? "account" : "mfa");
        } else {
          setStep("account");
        }
      }
    } catch (caught) {
      setPendingError(getErrorMessage(caught));
    } finally {
      setPendingChecking(false);
    }
  }, [client, profile, role, sessionUser]);

  useEffect(() => {
    if (!profile || profile.verification_status !== "pending") return undefined;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") refreshPendingProfile();
    }, 15000);
    window.addEventListener("focus", refreshPendingProfile);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", refreshPendingProfile);
    };
  }, [profile, refreshPendingProfile]);

  const updateSecurityMethod = async (securityMethod) => {
    const { error: updateError } = await client.rpc("set_optional_security_method", {
      p_method: securityMethod,
    });
    if (updateError) throw updateError;
    setProfile((current) => current && ({
      ...current,
      security_method: securityMethod,
      security_setup_complete: securityMethod !== null,
    }));
  };

  const dispatch = async (action) => {
    setWorkspaceError("");
    try {
      const result = await persistAction(client, action, {
        role: profile.role,
        userId: sessionUser.id,
        organizationId: profile.organization_id,
      });
      scheduleWorkspaceRefresh();
      return result ?? true;
    } catch (caught) {
      scheduleWorkspaceRefresh(0);
      setWorkspaceError(getErrorMessage(caught));
      return false;
    }
  };

  const updateProfile = async ({ name, avatarPath = profile.avatar_path }) => {
    const { error: updateError } = await client.rpc("update_my_portal_profile", {
      p_display_name: name.trim(),
      p_avatar_path: avatarPath || null,
    });
    if (updateError) {
      setWorkspaceError(getErrorMessage(updateError));
      return false;
    }
    setProfile({ ...profile, display_name: name.trim(), avatar_path: avatarPath });
    return true;
  };

  if (currentPath === "/lab" || currentPath === "/pharmacy") return null;
  if (currentPath === "/") return <PublicLanding theme={theme} setTheme={setTheme} />;
  if (!isKnownPath) {
    return (
      <div className="cl" data-theme={theme}>
        <Notice title="Portal link required" theme={theme} setTheme={setTheme}>
          This address does not open a RoseHeal workspace. Use the exact portal link provided for your account.
        </Notice>
      </div>
    );
  }
  if (!client && !(currentPath === "/partners" && !role)) {
    return <Notice title="Connect RoseHeal to Supabase" theme={theme} setTheme={setTheme}>
      No live authentication or database is configured. Add the project URL and publishable key from your Supabase project to a local <code>.env.local</code> file, then apply the SQL migration before inviting users. Never put a service-role key in the browser app.
    </Notice>;
  }
  if (loading && sessionUser) {
    return <Notice title="Loading secure session" theme={theme} setTheme={setTheme}>Checking your authenticated account…</Notice>;
  }
  if (wrongPortal) {
    return <PortalAccessNotice
      accountRole={wrongPortal}
      route={currentPath}
      email={sessionUser?.email}
      theme={theme}
      setTheme={setTheme}
      error={error}
      onSwitchAccount={signOut}
    />;
  }
  if (partnerAccountProvisioning) {
    return <div className="cl" data-theme={theme}><Notice
      title="Partner account awaiting access"
      theme={theme}
      setTheme={setTheme}
      onSignOut={signOut}
      onCheck={() => loadAccount(sessionUser)}
      checking={loading}
      error={error}
    >This sign-in is valid, but it has not been assigned to a laboratory or pharmacy workspace yet. Ask the RoseHeal owner to provision this account, then use Check access.</Notice></div>;
  }
  if (isAdminRoute) return <AdminDashboard client={client} user={sessionUser} context={adminContext} error={error} theme={theme} setTheme={setTheme} onSignOut={signOut} />;
  if (sessionUser && profile && profile.verification_status === "pending") {
    if (profile.role === "doctor") {
      if (!profile.license_number) {
        return <DoctorPendingWorkspace
          name={profile.display_name || "Doctor"}
          email={profile.contact_email || sessionUser.email}
          licenseNumber={profile.license_number}
          licenseValue={id}
          onLicenseChange={(value) => { setId(value); setPendingError(""); setError(""); }}
          onSubmitLicense={submitDoctorRegistration}
          error={pendingError || error}
          checking={busy || pendingChecking}
          onCheck={refreshPendingProfile}
          onSignOut={signOut}
          theme={theme}
          setTheme={setTheme}
        />;
      }
      return <VerificationPending email={profile.contact_email || sessionUser.email} error={pendingError || error} checking={pendingChecking} onCheck={refreshPendingProfile} onSignOut={signOut} theme={theme} setTheme={setTheme} />;
    }
    return <div className="cl" data-theme={theme}><Notice title="Partner access pending" theme={theme} setTheme={setTheme} onSignOut={signOut} onCheck={refreshPendingProfile} checking={pendingChecking} error={pendingError || error}>Your partner account is awaiting activation by a RoseHeal administrator. Once active, you can open your workspace and optionally enable extra security in Profile settings.</Notice></div>;
  }
  if (sessionUser && profile && step === "mfa") return <div className="cl" data-theme={theme}><MfaChallenge client={client} onVerified={async () => { await refreshWorkspace(true); setStep("account"); }} onSignOut={signOut} externalError={error} theme={theme} setTheme={setTheme} /></div>;
  if (sessionUser && profile && profile.verification_status === "suspended") {
    return <div className="cl" data-theme={theme}><Notice title="Account access is suspended" theme={theme} setTheme={setTheme} onSignOut={signOut} error={error}>Contact your RoseHeal administrator for assistance.</Notice></div>;
  }
  if (sessionUser && profile && profile.verification_status === "active") {
    const Screen = SCREENS[profile.role];
    const user = {
      name: profile.display_name || sessionUser.email || "RoseHeal user",
      id: profile.license_number || sessionUser.email,
      email: sessionUser.email,
      provider: sessionUser.app_metadata?.provider || "OAuth",
      verificationStatus: profile.verification_status,
      securityMethod: profile.security_method,
      avatarPath: profile.avatar_path,
      roleLabel: profile.organization_name || ROLES.find((item) => item.key === profile.role)?.name,
    };
    return (
      <div className="cl" data-theme={theme}>
        <Shell role={profile.role} sec={sec} setSec={setSec} user={user} theme={theme} setTheme={setTheme} exit={signOut} badges={badges} authError={error} client={client} authUserId={sessionUser.id}>
          {workspaceLoading ? <WorkspaceLoading /> : <>
            {workspaceError && <p className="workspace-error" role="alert">{workspaceError} <button className="lnk" onClick={() => refreshWorkspace(true)}>Reload workspace</button></p>}
            {sec === "wallet"
              ? <DoctorWallet client={client} />
              : sec === "dashboard"
                ? <DoctorDashboard client={client} />
                : sec === "profile"
                  ? <Profile role={profile.role} user={user} setUser={updateProfile} onSecurityMethodChange={updateSecurityMethod} theme={theme} setTheme={setTheme} client={client} authUserId={sessionUser.id} />
                  : <Screen sec={sec} s={workspace} dispatch={dispatch} user={user} setSec={setSec} setBadges={setBadges} actionError={workspaceError} />}
          </>}
        </Shell>
      </div>
    );
  }

  return (
    <div className="cl" data-theme={theme}>
      <AuthFlow
        step={step}
        role={ROLES.find((item) => item.key === role)}
        allowedRoles={allowedRoles}
        id={id}
        userEmail={sessionUser?.email}
        error={error}
        checking={busy}
        theme={theme}
        setTheme={setTheme}
        onSelectRole={selectRole}
        onChangeId={(value) => { setId(value); setError(""); }}
        onSubmitId={submitDoctorRegistration}
        onSkipId={skipDoctorRegistration}
        onBackToRoles={() => { setRole(null); setStep("role"); setId(""); setError(""); }}
        onUseDifferentId={() => { setStep("role"); setRole(null); setError(""); }}
        onSignIn={signIn}
        onPasswordSignIn={signInWithPassword}
        onSendDoctorCode={sendDoctorCode}
        onVerifyDoctorCode={verifyDoctorCode}
        onSignOut={signOut}
      />
    </div>
  );
}
