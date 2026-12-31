import { Component, lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ROLES } from "./data/config.js";
import { createWorkflowReference, serializeWorkflowMessage } from "./data/workflowMessages.js";
import { Profile, Shell } from "./components/Shell.jsx";
import { authReturnPathForRole, clearAuthReturnPath, rememberAuthReturnPath } from "./lib/authRedirect.js";
import { shouldPreserveAccountOnError, shouldReloadAccount } from "./lib/authSession.js";
import { profileRequiresAuthenticator } from "./lib/securityPolicy.js";
import { getWorkspaceSessionKey } from "./lib/workspaceSession.js";
import { FeedbackDialog, Icon, NetworkStatusBanner, ThemeToggle } from "./components/ui.jsx";
import {
  readCachedAdminContext,
  readCachedAuthSession,
  readCachedProfile,
  readCachedWorkspace,
  readCoreSectionCache,
  writeCachedAdminContext,
  writeCachedProfile,
  writeCachedWorkspace,
  writeCoreSectionCache,
} from "./lib/workspaceCache.js";

const getErrorMessage = (error) => error?.message || "Something went wrong. Please try again.";
const LIVE_LOAD_TIMEOUT_MS = 4000;
const coreSectionPromises = new Map();
const coreSectionListeners = new Map();

function coreSectionKey(role, userId, organizationId, sec) {
  const group = role === "doctor"
    ? ["home", "cases", "rx", "patients"].includes(sec) ? "doctor-core"
      : sec === "msgs" ? "msgs" : "other"
    : role === "lab"
      ? ["home", "queue", "verify", "results"].includes(sec) ? "lab-orders"
        : sec === "tests" ? "lab-tests"
          : sec === "msgs" ? "msgs" : "other"
      : role === "pharmacy"
        ? ["home", "incoming", "done"].includes(sec) ? "pharmacy-rx"
          : sec === "stock" ? "stock"
            : sec === "msgs" ? "msgs" : "other"
        : "other";
  return `${role}:${userId}:${organizationId || ""}:${group}`;
}

function loadCoreSectionCached(client, identity, sec, onPartial) {
  const key = coreSectionKey(identity.role, identity.userId, identity.organization_id, sec);
  let promise = coreSectionPromises.get(key);
  if (onPartial) {
    const listeners = coreSectionListeners.get(key) || new Set();
    listeners.add(onPartial);
    coreSectionListeners.set(key, listeners);
    if (promise) promise.then((core) => {
      onPartial({
        conversations: core.conversations,
        orders: core.orders,
        rx: core.rx,
        patients: core.patients,
        stock: core.stock,
        catalogue: core.catalogue,
      });
      listeners.delete(onPartial);
    }, () => listeners.delete(onPartial));
  }
  if (!promise) {
    promise = import("./data/workspace.js").then(({ loadCoreSection }) => loadCoreSection(
      client,
      identity.role,
      identity.userId,
      identity.organization_id,
      sec,
      (partial) => {
        writeCoreSectionCache(identity.userId, identity.role, sec, partial);
        coreSectionListeners.get(key)?.forEach((listener) => listener(partial));
      },
    ));
    coreSectionPromises.set(key, promise);
    promise.catch(() => coreSectionPromises.delete(key));
  }
  return promise;
}

function clearCoreSectionCache(identity) {
  const prefix = `${identity.role}:${identity.userId}:${identity.organization_id || ""}:`;
  coreSectionPromises.forEach((_, key) => {
    if (key.startsWith(prefix)) coreSectionPromises.delete(key);
  });
  coreSectionListeners.forEach((_, key) => {
    if (key.startsWith(prefix)) coreSectionListeners.delete(key);
  });
}
const isExpiredJwtError = (error) => /jwt expired|token is expired|expired token/i.test(error?.message || "");
const EMPTY_WORKSPACE = {
  orders: [],
  rx: [],
  stock: [],
  catalogue: [],
  patients: [],
  patientComments: [],
  patientReports: [],
  patientRecordsError: "",
};
const SCREEN_IMPORTERS = {
  doctor: () => import("./features/Doctor.jsx"),
  lab: () => import("./features/Lab.jsx"),
  pharmacy: () => import("./features/Pharmacy.jsx"),
};
const ADMIN_IMPORTER = () => import("./features/AdminDashboard.jsx");
const DOCTOR_DASHBOARD_IMPORTER = () => import("./features/DoctorDashboard.jsx");
const DOCTOR_WALLET_IMPORTER = () => import("./features/DoctorWallet.jsx");
const AuthFlow = lazy(() => import("./features/AuthFlow.jsx"));
const MfaChallenge = lazy(() => import("./features/MfaChallenge.jsx"));
const AdminDashboard = lazy(ADMIN_IMPORTER);
const PublicLanding = lazy(() => import("./features/PublicLanding.jsx"));
const Doctor = lazy(SCREEN_IMPORTERS.doctor);
const DoctorDashboard = lazy(DOCTOR_DASHBOARD_IMPORTER);
const DoctorWallet = lazy(DOCTOR_WALLET_IMPORTER);
const Lab = lazy(SCREEN_IMPORTERS.lab);
const Pharmacy = lazy(SCREEN_IMPORTERS.pharmacy);
const SCREENS = { doctor: Doctor, lab: Lab, pharmacy: Pharmacy };
const ENTRY_ROLES = {
  "/doctors": ["doctor"],
  "/partners": ["lab", "pharmacy"],
};
const APP_PATHS = new Set(["/", "/doctors", "/partners", "/admin"]);

function Notice({
  title,
  children,
  onSignOut,
  onCheck,
  checking,
  error,
  theme,
  setTheme,
  onRequestAccess,
  requestAccessBusy,
  requestAlreadySent,
}) {
  return (
    <div className="cl" data-theme={theme}><div className="entry"><div className="wrap">
      <header className="bar"><div className="brand"><span className="mark" />RoseHeal</div>{setTheme && <ThemeToggle theme={theme} setTheme={setTheme} />}</header>
      <div className="solo"><section className="gate">
        <span className="pill lg"><span className="live-dot" />Account status</span>
        <h2 className="serif">{title}</h2>
        <p className="sub">{children}</p>
        {error && <p className="st warn" role="alert">{error}</p>}
        {requestAlreadySent && <p className="st ok" role="status">Access request sent to RoseHeal administrators.</p>}
        {onRequestAccess && !requestAlreadySent && <button className="btn wide" style={{ marginTop: 16 }} disabled={requestAccessBusy} onClick={onRequestAccess}>{requestAccessBusy ? "Sending request…" : "Request partner access"}</button>}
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

function AppChunkLoading({ theme }) {
  return <div className="cl" data-theme={theme}><WorkspaceLoading /></div>;
}

function AppChunkError({ theme }) {
  return (
    <div className="cl" data-theme={theme}>
      <div className="entry"><div className="wrap"><div className="solo">
        <section className="gate" role="alert">
          <h2 className="serif">This screen could not load</h2>
          <p className="sub">Check your connection, then reload RoseHeal.</p>
          <button className="btn wide" onClick={() => window.location.reload()}>Reload RoseHeal</button>
        </section>
      </div></div></div>
    </div>
  );
}

function CachedWorkspaceView({ role, profile, workspace, adminContext }) {
  const name = profile?.display_name || "RoseHeal user";
  const items = role === "doctor"
    ? [
        ["Patients", workspace?.patients?.length || 0],
        ["Lab requests", workspace?.orders?.length || 0],
        ["Prescriptions", workspace?.rx?.length || 0],
      ]
    : role === "lab"
      ? [["Lab requests", workspace?.orders?.length || 0], ["Conversations", workspace?.conversations?.length || 0]]
      : role === "pharmacy"
        ? [["Prescriptions", workspace?.rx?.length || 0], ["Stock", workspace?.stock?.length || 0], ["Conversations", workspace?.conversations?.length || 0]]
        : [["Administrator", adminContext?.tier_name || "Active"], ["Organizations", adminContext?.organization_count || 0]];
  const sections = role === "doctor"
    ? [
        ["Patients", (workspace?.patients || []).map((patient) => `${patient.displayName || "Patient"}${patient.patientCode ? ` · ${patient.patientCode}` : ""}`)],
        ["Lab requests", (workspace?.orders || []).map((order) => `${order.patient || "Patient"} · ${order.status || "Request"}`)],
        ["Prescriptions", (workspace?.rx || []).map((prescription) => `${prescription.patient || "Patient"} · ${prescription.status || "Prescription"}`)],
        ["Conversations", (workspace?.conversations || []).map((conversation) => `${conversation.patient || "Conversation"} · ${conversation.partnerRole || ""}`)],
      ]
    : role === "lab"
      ? [
          ["Lab requests", (workspace?.orders || []).map((order) => `${order.patient || "Patient"} · ${order.status || "Request"}`)],
          ["Catalogue", (workspace?.catalogue || []).map((item) => `${item.test || "Test"} · ₦${item.price || 0}`)],
          ["Conversations", (workspace?.conversations || []).map((conversation) => `${conversation.patient || "Conversation"} · ${conversation.partnerRole || ""}`)],
        ]
      : role === "pharmacy"
        ? [
            ["Prescriptions", (workspace?.rx || []).map((prescription) => `${prescription.patient || "Patient"} · ${prescription.status || "Prescription"}`)],
            ["Stock", (workspace?.stock || []).map((item) => `${item.drug || "Medicine"} ${item.strength || ""} · ${item.qty ?? 0}`)],
            ["Conversations", (workspace?.conversations || []).map((conversation) => `${conversation.patient || "Conversation"} · ${conversation.partnerRole || ""}`)],
          ]
        : [];
  return (
    <div className="cl" data-theme="light">
      <div className="entry"><div className="wrap"><div className="solo">
        <section className="gate" role="status">
          <span className="pill lg"><span className="live-dot" />Opening live workspace</span>
          <h2 className="serif">{name}</h2>
          <p className="sub">Your recently used workspace is ready while the live session is verified.</p>
          <div className="workspace-skeleton-metrics">{items.map(([label, value]) => <i key={label}><b>{value}</b><span>{label}</span></i>)}</div>
          {sections.map(([label, values]) => values.length > 0 && <div key={label} style={{ marginTop: 18, textAlign: "left" }}>
            <b>{label}</b>
            <ul style={{ listStyle: "none", padding: 0, margin: "6px 0 0" }}>
              {values.map((value, index) => <li key={`${label}-${index}`} style={{ padding: "7px 0", borderBottom: "1px solid rgba(127,127,127,.18)" }}>{value}</li>)}
            </ul>
          </div>)}
        </section>
      </div></div></div>
    </div>
  );
}

class AppChunkBoundary extends Component {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error) {
    console.error("Could not load a RoseHeal screen:", error);
  }

  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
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
  const cachedAuth = useMemo(() => readCachedAuthSession(), []);
  const cachedProfile = useMemo(() => (
    cachedAuth?.user?.id && role ? readCachedProfile(cachedAuth.user.id, role) : null
  ), [cachedAuth, role]);
  const cachedAdminContext = useMemo(() => (
    cachedAuth?.user?.id && currentPath === "/admin" ? readCachedAdminContext(cachedAuth.user.id) : null
  ), [cachedAuth, currentPath]);
  const [step, setStep] = useState(() => (
    currentPath === "/doctors"
    || (currentPath === "/partners"
      && ["lab", "pharmacy"].includes(new URLSearchParams(window.location.search).get("role")))
      ? "auth"
      : "role"
  ));
  const scope = isAdminRoute ? "admin" : role || (isDoctorEntry ? "doctor" : null);
  const [clientState, setClientState] = useState(null);
  const activeClientState = clientState?.scope === scope ? clientState : null;
  const client = activeClientState?.client || null;
  const clientLoading = Boolean(scope) && !activeClientState;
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
  const [doctorReferralCode] = useState(() => new URLSearchParams(window.location.search).get("ref"));
  const [error, setError] = useState("");
  const [accountCheckError, setAccountCheckError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(Boolean(client));
  const [sessionUser, setSessionUser] = useState(cachedAuth?.user || null);
  const [profile, setProfile] = useState(cachedProfile);
  const [adminContext, setAdminContext] = useState(cachedAdminContext);
  const [liveAccountReady, setLiveAccountReady] = useState(false);
  const [wrongPortal, setWrongPortal] = useState(null);
  const [partnerAccountProvisioning, setPartnerAccountProvisioning] = useState(false);
  const [partnerAccessRequestStatus, setPartnerAccessRequestStatus] = useState(null);
  const [partnerAccessRequestBusy, setPartnerAccessRequestBusy] = useState(false);
  const [workspace, setWorkspace] = useState(() => {
    const cachedCore = cachedAuth?.user?.id && role
      ? readCoreSectionCache(cachedAuth.user.id, role, "home")
      : null;
    return cachedCore ? { ...EMPTY_WORKSPACE, ...cachedCore } : EMPTY_WORKSPACE;
  });
  const [cachedWorkspace, setCachedWorkspace] = useState(null);
  const [cacheReadDone, setCacheReadDone] = useState(false);
  const [workspaceLoading, setWorkspaceLoading] = useState(false);
  const [liveWorkspaceReady, setLiveWorkspaceReady] = useState(false);
  const [workspaceError, setWorkspaceError] = useState("");
  const [actionError, setActionError] = useState("");
  const [networkOffline, setNetworkOffline] = useState(() => !navigator.onLine);
  const [feedback, setFeedback] = useState(null);
  const [badges, setBadges] = useState({});
  const [sec, setSec] = useState("home");
  const secRef = useRef("home");
  const [pendingError, setPendingError] = useState("");
  const [pendingChecking, setPendingChecking] = useState(false);
  const workspaceRefreshTimer = useRef(null);
  const workspaceRequestRef = useRef(0);
  const coreRequestRef = useRef(0);
  const loadedWorkspaceKeyRef = useRef(null);
  const accountWorkspaceKeyRef = useRef(null);
  const lastForegroundRefreshRef = useRef(0);
  const sessionUserRef = useRef(null);
  const assuranceLevelRef = useRef({ level: null, expiresAt: 0 });
  const feedbackTimerRef = useRef(null);
  const workspaceUserId = sessionUser?.id;
  const workspaceRole = profile?.role;
  const workspaceOrganizationId = profile?.organization_id;
  const workspaceVerificationStatus = profile?.verification_status;
  const workspaceSecurityMethod = profile?.security_method;
  const workspaceIdentity = useMemo(() => {
    if (!workspaceRole || !workspaceUserId) return null;
    return {
      userId: workspaceUserId,
      role: workspaceRole,
      organization_id: workspaceOrganizationId,
      verification_status: workspaceVerificationStatus,
      security_method: workspaceSecurityMethod,
    };
  }, [workspaceOrganizationId, workspaceRole, workspaceSecurityMethod, workspaceUserId, workspaceVerificationStatus]);
  const currentWorkspaceKey = getWorkspaceSessionKey(workspaceIdentity?.userId, workspaceIdentity);
  const lastCoreSectionRef = useRef(sec);

  useEffect(() => { secRef.current = sec; }, [sec]);

  useLayoutEffect(() => {
    if (!cachedAuth?.user?.id || !role) return;
    const cachedCore = readCoreSectionCache(cachedAuth.user.id, role, sec);
    if (cachedCore) setWorkspace((current) => ({ ...current, ...cachedCore }));
  }, [cachedAuth, role, sec]);

  useEffect(() => {
    setLiveWorkspaceReady(false);
  }, [currentWorkspaceKey]);

  useEffect(() => {
    if (!client || !workspaceIdentity || !currentWorkspaceKey) return;
    const sections = workspaceIdentity.role === "doctor" ? ["home", "msgs"]
      : workspaceIdentity.role === "lab" ? ["home", "tests", "msgs"]
        : workspaceIdentity.role === "pharmacy" ? ["home", "stock", "msgs"] : [];
    sections.forEach((section) => {
      const cachedCore = readCoreSectionCache(workspaceIdentity.userId, workspaceIdentity.role, section);
      if (cachedCore) setWorkspace((current) => ({ ...current, ...cachedCore }));
      loadCoreSectionCached(client, workspaceIdentity, section).catch((caught) => {
        console.error("Could not prefetch core workspace section:", caught);
      });
    });
  }, [client, currentWorkspaceKey, workspaceIdentity]);

  useEffect(() => {
    if (!client || !workspaceIdentity || !currentWorkspaceKey
      || sec === lastCoreSectionRef.current
      || loadedWorkspaceKeyRef.current === currentWorkspaceKey) return;
    lastCoreSectionRef.current = sec;
    let active = true;
    const requestId = ++coreRequestRef.current;
    loadCoreSectionCached(client, workspaceIdentity, sec, (partial) => {
      if (!active || requestId !== coreRequestRef.current) return;
      setWorkspace((current) => ({ ...current, ...partial }));
      setWorkspaceLoading(false);
    })
      .then((core) => {
        if (!active || requestId !== coreRequestRef.current) return;
        setWorkspace((current) => ({
          ...current,
          conversations: core.conversations,
          orders: core.orders,
          rx: core.rx,
          patients: core.patients,
          stock: core.stock,
          catalogue: core.catalogue,
        }));
        setWorkspaceLoading(false);
      })
      .catch((caught) => {
        if (active && requestId === coreRequestRef.current) console.error("Could not load core workspace section:", caught);
      });
    return () => { active = false; };
  }, [client, currentWorkspaceKey, sec, workspaceIdentity]);

  useEffect(() => {
    let active = true;
    if (!cachedAuth?.user?.id || !role) {
      setCacheReadDone(true);
      return () => { active = false; };
    }
    readCachedWorkspace(cachedAuth.user.id, role).then((workspace) => {
      if (active) {
        setCachedWorkspace(workspace);
        if (workspace) setWorkspace(workspace);
        setCacheReadDone(true);
      }
    });
    return () => { active = false; };
  }, [cachedAuth, role]);

  useEffect(() => {
    if (!scope) return undefined;
    let active = true;
    import("./lib/supabase.js")
      .then(({ getSupabaseClient }) => {
        if (active) setClientState({ scope, client: getSupabaseClient(scope), error: "" });
      })
      .catch((caught) => {
        if (active) setClientState({ scope, client: null, error: getErrorMessage(caught) });
      });
    return () => { active = false; };
  }, [scope]);

  useEffect(() => {
    const roleCanOpenWorkspace = profile?.verification_status === "active"
      || (profile?.role === "doctor" && profile?.verification_status === "pending");
    const importer = roleCanOpenWorkspace ? SCREEN_IMPORTERS[profile.role] : null;
    if (!importer) return undefined;
    let active = true;
    importer().catch((caught) => {
      if (active) console.error(`Could not preload the ${profile.role} workspace screen:`, caught);
    });
    if (profile.role === "doctor") {
      Promise.all([DOCTOR_DASHBOARD_IMPORTER(), DOCTOR_WALLET_IMPORTER()]).catch((caught) => {
        if (active) console.error("Could not preload the doctor dashboard and wallet:", caught);
      });
    }
    return () => { active = false; };
  }, [profile?.role, profile?.verification_status]);

  useEffect(() => {
    if (!isAdminRoute) return undefined;
    let active = true;
    ADMIN_IMPORTER().catch((caught) => {
      if (active) console.error("Could not preload the administrator dashboard:", caught);
    });
    return () => { active = false; };
  }, [isAdminRoute]);

  useEffect(() => {
    const markOnline = () => setNetworkOffline(false);
    const markOffline = () => setNetworkOffline(true);
    window.addEventListener("online", markOnline);
    window.addEventListener("offline", markOffline);
    return () => {
      window.removeEventListener("online", markOnline);
      window.removeEventListener("offline", markOffline);
    };
  }, []);

  useEffect(() => () => window.clearTimeout(feedbackTimerRef.current), []);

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
    window.dispatchEvent(new CustomEvent("roseheal:theme-change", { detail: theme }));
  }, [theme]);

  const loadAccount = useCallback(async (authUser) => {
    if (!authUser) {
      workspaceRequestRef.current += 1;
      sessionUserRef.current = null;
      loadedWorkspaceKeyRef.current = null;
      accountWorkspaceKeyRef.current = null;
      setSessionUser(null);
      setProfile(null);
      setAdminContext(null);
      setWrongPortal(false);
      setPartnerAccountProvisioning(false);
      setPartnerAccessRequestStatus(null);
      setWorkspace(EMPTY_WORKSPACE);
      setWorkspaceLoading(false);
      setWorkspaceError("");
      setAccountCheckError(false);
      setLoading(false);
      setLiveAccountReady(true);
      return;
    }

    setLiveAccountReady(false);
    const existingSession = sessionUserRef.current?.id === authUser.id;
    if (!existingSession) {
      workspaceRequestRef.current += 1;
      loadedWorkspaceKeyRef.current = null;
      accountWorkspaceKeyRef.current = null;
      setWorkspace(EMPTY_WORKSPACE);
      setWorkspaceLoading(false);
      setWorkspaceError("");
      setLoading(true);
    }
    sessionUserRef.current = authUser;
    setError("");
    setAccountCheckError(false);
    setWrongPortal(null);
    setPartnerAccountProvisioning(false);
    setPartnerAccessRequestStatus(null);
    try {
      clearAuthReturnPath();
      if (isAdminRoute) {
        workspaceRequestRef.current += 1;
        accountWorkspaceKeyRef.current = null;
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
        loadedWorkspaceKeyRef.current = null;
        setWorkspace(EMPTY_WORKSPACE);
        setWorkspaceLoading(false);
        setSessionUser(authUser);
        setProfile(null);
        setAdminContext(adminAccess);
        writeCachedAdminContext(authUser.id, adminAccess);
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

      let { data: currentProfile, error: profileError } = await client.rpc("my_portal_profile", {
        p_role: role,
      });
      if (profileError) throw profileError;

      if (!currentProfile && role === "doctor" && isDoctorEntry) {
        const { error: registrationError } = await client.rpc("register_doctor_skip_license", {
          p_referral_code: doctorReferralCode,
        });
        if (registrationError) throw registrationError;
        const registeredProfile = await client.rpc("my_portal_profile", { p_role: "doctor" });
        if (registeredProfile.error) throw registeredProfile.error;
        currentProfile = registeredProfile.data;
        if (!currentProfile) throw new Error("Your doctor workspace could not be created. Please try again.");
      }

      if (!currentProfile) {
        workspaceRequestRef.current += 1;
        loadedWorkspaceKeyRef.current = null;
        accountWorkspaceKeyRef.current = null;
        setWorkspace(EMPTY_WORKSPACE);
        setWorkspaceLoading(false);
        if (role === "lab" || role === "pharmacy") {
          const { data: accessRequest, error: accessRequestError } = await client.rpc("partner_access_request_status", {
            p_role: role,
          });
          if (accessRequestError) throw accessRequestError;
          setPartnerAccessRequestStatus(accessRequest?.status || null);
        }
        setSessionUser(authUser);
        setProfile(null);
        setRole(role);
        setPartnerAccountProvisioning(true);
        setError("");
        return;
      }

      sessionStorage.removeItem("carelink.requested_role");
      sessionStorage.removeItem("carelink.doctor_license");
      setWrongPortal(null);
      setPartnerAccountProvisioning(false);
      setSessionUser(authUser);
      setProfile(currentProfile);
      writeCachedProfile(authUser.id, currentProfile.role, currentProfile);
      setRole(currentProfile.role);
      setError("");
      setPendingError("");
      const nextWorkspaceKey = getWorkspaceSessionKey(authUser.id, currentProfile);
      const doctorWorkspaceAvailable = currentProfile.role === "doctor"
        && ["pending", "active"].includes(currentProfile.verification_status);
      if (nextWorkspaceKey !== accountWorkspaceKeyRef.current) {
        workspaceRequestRef.current += 1;
        setWorkspace(EMPTY_WORKSPACE);
        setWorkspaceError("");
      }
      accountWorkspaceKeyRef.current = nextWorkspaceKey;
      setWorkspaceLoading(Boolean(nextWorkspaceKey && nextWorkspaceKey !== loadedWorkspaceKeyRef.current));
      if (currentProfile.verification_status === "pending" && !doctorWorkspaceAvailable) {
        setStep("pending");
      } else if (profileRequiresAuthenticator(currentProfile)) {
        const { data: assurance, error: assuranceError } = await client.auth.mfa.getAuthenticatorAssuranceLevel();
        if (assuranceError) throw assuranceError;
        assuranceLevelRef.current = { level: assurance.currentLevel, expiresAt: Date.now() + 30000 };
        setStep(assurance.currentLevel === "aal2" ? "account" : "mfa");
      } else {
        setStep("account");
      }
    } catch (caught) {
      if (shouldPreserveAccountOnError(existingSession, sessionUserRef.current?.id, authUser.id)) {
        setError(getErrorMessage(caught));
        setAccountCheckError(true);
        return;
      }
      sessionUserRef.current = null;
      loadedWorkspaceKeyRef.current = null;
      accountWorkspaceKeyRef.current = null;
      setSessionUser(null);
      setProfile(null);
      setAdminContext(null);
      setWrongPortal(false);
      setPartnerAccountProvisioning(false);
      setWorkspace(EMPTY_WORKSPACE);
      setWorkspaceLoading(false);
      setAccountCheckError(false);
      setError(getErrorMessage(caught));
      setStep("role");
    } finally {
      setLoading(false);
      setLiveAccountReady(true);
    }
  }, [client, currentPath, doctorReferralCode, isAdminRoute, isDoctorEntry, role]);

  const requestPartnerAccess = async () => {
    if (role !== "lab" && role !== "pharmacy") return;
    setPartnerAccessRequestBusy(true);
    setError("");
    try {
      const { data, error: requestError } = await client.rpc("request_partner_access", {
        p_role: role,
      });
      if (requestError) throw requestError;
      setPartnerAccessRequestStatus(data?.status || "pending");
    } catch (caught) {
      setError(getErrorMessage(caught));
    } finally {
      setPartnerAccessRequestBusy(false);
    }
  };

  useEffect(() => {
    if (!isKnownPath) return undefined;
    if (!client) {
      setLoading(false);
      return undefined;
    }
    setLoading(true);
    let active = true;
    const accountTimeout = window.setTimeout(() => {
      setLiveAccountReady(true);
      setWorkspaceLoading(false);
      setWorkspace(EMPTY_WORKSPACE);
      setLoading(false);
      setCachedFallbackReleased(true);
    }, LIVE_LOAD_TIMEOUT_MS);
    if (cachedAuth?.user) {
      client.auth.getSession().then(({ data, error }) => {
        if (error) throw error;
        return loadAccount(data.session?.user ?? null);
      }).catch((caught) => {
        setError(getErrorMessage(caught));
        setLoading(false);
      }).finally(() => window.clearTimeout(accountTimeout));
    } else {
      window.clearTimeout(accountTimeout);
    }
    const { data: listener } = client.auth.onAuthStateChange((event, session) => {
      if (!shouldReloadAccount(event, sessionUserRef.current?.id, session?.user?.id)) return;
      window.setTimeout(() => {
        if (!active) return;
        loadAccount(session?.user ?? null).catch((caught) => {
          setError(getErrorMessage(caught));
          setLoading(false);
        });
      }, 0);
    });
    return () => {
      active = false;
      listener.subscription.unsubscribe();
    };
  }, [cachedAuth, client, isKnownPath, loadAccount]);

  const retryAccountCheck = useCallback(() => {
    if (sessionUser) void loadAccount(sessionUser);
  }, [loadAccount, sessionUser]);

  const refreshWorkspace = useCallback(async (showLoading = false) => {
    if (!client || !workspaceIdentity || !currentWorkspaceKey) return;
    const requestId = ++workspaceRequestRef.current;
    const workspaceAlreadyLoaded = loadedWorkspaceKeyRef.current === currentWorkspaceKey;
    if (showLoading && !workspaceAlreadyLoaded) setWorkspaceLoading(true);
    try {
      const cachedAssurance = assuranceLevelRef.current;
      if (profileRequiresAuthenticator(workspaceIdentity)
        && (cachedAssurance.expiresAt <= Date.now() || !cachedAssurance.level)) {
        const { data: assurance, error: assuranceError } = await client.auth.mfa.getAuthenticatorAssuranceLevel();
        if (assuranceError) throw assuranceError;
        assuranceLevelRef.current = { level: assurance.currentLevel, expiresAt: Date.now() + 30000 };
      }
      if (profileRequiresAuthenticator(workspaceIdentity)
        && assuranceLevelRef.current.level !== "aal2") {
        if (requestId === workspaceRequestRef.current) {
          setWorkspace(EMPTY_WORKSPACE);
          setWorkspaceLoading(false);
          setStep("mfa");
        }
        return;
      }
      const { loadWorkspace } = await import("./data/workspace.js");
      const corePromise = loadCoreSectionCached(
        client,
        workspaceIdentity,
        secRef.current,
        (partial) => {
          if (requestId === workspaceRequestRef.current) {
            setWorkspace((current) => ({ ...current, ...partial }));
            setWorkspaceLoading(false);
          }
        },
      )
        .then((core) => {
          if (requestId === workspaceRequestRef.current) {
            setWorkspace((current) => ({
              ...current,
              conversations: core.conversations,
              orders: core.orders,
              rx: core.rx,
              patients: core.patients,
              stock: core.stock,
              catalogue: core.catalogue,
            }));
            setWorkspaceLoading(false);
          }
        })
        .catch((caught) => {
          if (requestId === workspaceRequestRef.current) console.error("Could not load core workspace section:", caught);
        });
      const fullLoadTimeout = window.setTimeout(() => {
        if (requestId === workspaceRequestRef.current) setWorkspaceLoading(false);
      }, LIVE_LOAD_TIMEOUT_MS);
      loadWorkspace(client, workspaceIdentity.role, workspaceIdentity.userId, workspaceIdentity.organization_id)
        .then((current) => {
          writeCachedWorkspace(workspaceIdentity.userId, workspaceIdentity.role, current);
          clearCoreSectionCache(workspaceIdentity);
          if (requestId === workspaceRequestRef.current) {
            setWorkspace(current);
            setLiveWorkspaceReady(true);
            loadedWorkspaceKeyRef.current = currentWorkspaceKey;
            setWorkspaceError("");
          }
        })
        .catch((caught) => {
          if (requestId === workspaceRequestRef.current) setWorkspaceError(getErrorMessage(caught));
        })
        .finally(() => {
          window.clearTimeout(fullLoadTimeout);
          if (requestId === workspaceRequestRef.current) setWorkspaceLoading(false);
        });
      return;
    } catch (caught) {
      if (requestId === workspaceRequestRef.current) setWorkspaceError(getErrorMessage(caught));
    } finally {
      if (requestId === workspaceRequestRef.current) setWorkspaceLoading(false);
    }
  }, [client, currentWorkspaceKey, workspaceIdentity]);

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
    if (!client || !workspaceIdentity || !currentWorkspaceKey) return undefined;
    let active = true;
    const tables = workspaceIdentity.role === "doctor"
      ? ["cases", "doctor_patients", "doctor_patient_reports", "lab_requests", "lab_results", "prescriptions", "prescription_items", "messages", "attachments", "lab_catalogue", "care_workflow_events", "partner_conversations", "partner_messages"]
      : workspaceIdentity.role === "lab"
        ? ["cases", "lab_requests", "lab_results", "attachments", "lab_catalogue", "care_workflow_events", "partner_conversations", "partner_messages"]
        : ["prescriptions", "prescription_items", "messages", "attachments", "pharmacy_stock", "care_workflow_events", "partner_conversations", "partner_messages"];
    const channel = client.channel(`workspace:${workspaceIdentity.userId}`);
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
  }, [client, currentWorkspaceKey, refreshWorkspace, scheduleWorkspaceRefresh, workspaceIdentity]);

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
    if (!workspaceIdentity || !currentWorkspaceKey) return undefined;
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
  }, [currentWorkspaceKey, refreshWorkspace, workspaceIdentity]);

  const signOut = useCallback(async (reason = "") => {
    setError(reason);
    setAccountCheckError(false);
    try {
      const marker = JSON.parse(localStorage.getItem("roseheal.qr-linked-device") || "null");
      if (marker?.deviceId && marker.userId === sessionUserRef.current?.id) {
        const { error: revokeError } = await client.rpc("revoke_my_linked_device", { p_device_id: marker.deviceId });
        if (revokeError) console.error("Could not unlink this browser before signing out:", revokeError);
      }
      localStorage.removeItem("roseheal.qr-linked-device");
    } catch (storageError) {
      console.error("Could not clear the linked-device marker before signing out:", storageError);
    }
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
    loadedWorkspaceKeyRef.current = null;
    accountWorkspaceKeyRef.current = null;
    setRole(null);
    setStep("role");
    setWorkspace(EMPTY_WORKSPACE);
    setWorkspaceLoading(false);
    setWorkspaceError("");
    setSec("home");
    setError(reason);
    sessionStorage.removeItem("carelink.requested_role");
    sessionStorage.removeItem("carelink.doctor_license");
  }, [client]);

  useEffect(() => {
    if (!client) return undefined;
    let active = true;
    let checkingDevice = false;
    const checkLinkedDevice = async () => {
      if (checkingDevice) return;
      let marker;
      try {
        marker = JSON.parse(localStorage.getItem("roseheal.qr-linked-device") || "null");
      } catch (caught) {
        console.error("Could not read the linked-device marker:", caught);
        return;
      }
      if (!marker?.deviceId) return;
      checkingDevice = true;
      try {
        const { data: sessionData, error: sessionError } = await client.auth.getSession();
        if (sessionError) throw sessionError;
        const session = sessionData.session;
        if (!session) return;
        if (marker.userId !== session.user.id) {
          localStorage.removeItem("roseheal.qr-linked-device");
          return;
        }
        const { data: isActive, error: statusError } = await client.rpc("is_my_qr_linked_device_active", {
          p_device_id: marker.deviceId,
        });
        if (statusError) throw statusError;
        if (isActive === false && active) {
          localStorage.removeItem("roseheal.qr-linked-device");
          await signOut("This browser was signed out because it was removed from your linked devices.");
        }
      } catch (caught) {
        console.error("Could not verify linked-device access:", caught);
      } finally {
        checkingDevice = false;
      }
    };
    void checkLinkedDevice();
    const timer = window.setInterval(checkLinkedDevice, 20000);
    window.addEventListener("roseheal:qr-device-linked", checkLinkedDevice);
    const channel = sessionUser?.id
      ? client.channel(`linked-device-access:${sessionUser.id}`)
        .on("postgres_changes", {
          event: "UPDATE",
          schema: "public",
          table: "account_linked_devices",
          filter: `user_id=eq.${sessionUser.id}`,
        }, checkLinkedDevice)
        .subscribe()
      : null;
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener("roseheal:qr-device-linked", checkLinkedDevice);
      if (channel) client.removeChannel(channel);
    };
  }, [client, sessionUser?.id, signOut]);

  const selectRole = (item) => {
    if (currentPath === "/partners" && new URLSearchParams(window.location.search).get("role") !== item.key) {
      window.location.assign(`/partners?role=${item.key}`);
      return;
    }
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
    if (!liveAccountReady) {
      setActionError("Live account verification is still opening. Try again in a moment.");
      return false;
    }
    setWorkspaceError("");
    setActionError("");
    setFeedback(null);
    window.clearTimeout(feedbackTimerRef.current);
    try {
      const { persistAction, workflowCommentQuote } = await import("./data/workspace.js");
      const result = await persistAction(client, action, {
        role: profile.role,
        userId: sessionUser.id,
        organizationId: profile.organization_id,
      });
      let quoteDeliveryError = "";
      const workflowQuote = workflowCommentQuote(profile.role, action);
      if (workflowQuote) {
        const doctorConversation = workspace.conversations?.find((conversation) => conversation.partnerRole === "doctor");
        if (!doctorConversation) {
          quoteDeliveryError = "The doctor conversation is unavailable.";
        } else {
          try {
            const kind = profile.role === "lab" ? "lab" : "rx";
            const record = (kind === "lab" ? workspace.orders : workspace.rx).find((item) => item.id === action.id);
            const status = kind === "lab" ? "rejected" : action.patch.status;
            const reference = createWorkflowReference(kind, record || { id: action.id, status, patient: "Patient" }, { status });
            reference.eventId = null;
            reference.eventLabel = kind === "lab" ? "Request declined" : status === "substitute" ? "Alternative proposed" : "Prescription declined";
            await persistAction(client, {
              type: "partner-chat",
              id: doctorConversation.id,
              msg: { text: serializeWorkflowMessage(reference, workflowQuote) },
            }, {
              role: profile.role,
              userId: sessionUser.id,
              organizationId: profile.organization_id,
            });
          } catch (quoteError) {
            quoteDeliveryError = getErrorMessage(quoteError);
          }
        }
      }
      if (action.type !== "partner:availability") scheduleWorkspaceRefresh();
      if (action.type !== "partner:availability") {
        if (quoteDeliveryError) {
          setFeedback({
            type: "error",
            title: "Update saved; chat quote not sent",
            message: quoteDeliveryError,
          });
          feedbackTimerRef.current = window.setTimeout(() => setFeedback(null), 5200);
          return result ?? true;
        }
        const messages = {
          "order+": ["Lab request sent", "The laboratory has received the request."],
          "rx+": ["Prescription sent", "The pharmacy has received the prescription."],
          "patient-report+": ["Patient report saved", "The report has been added to the health profile."],
          "stock:import": ["Catalogue updated", "Medicine entries are ready for doctors to search."],
          "order:review": [action.accept ? "Request accepted" : "Request declined", action.accept ? "The doctor will see the updated status." : "The decline reason is recorded for the doctor."],
          "order~": ["Lab request updated", "The doctor will see the latest progress."],
          "rx~": ["Prescription updated", "The doctor will see the latest progress."],
          "request:cancel": ["Request cancelled", "The partner was notified and the reason is recorded in the request timeline."],
        };
        const [title, message] = messages[action.type] || ["Changes saved", "Your update has been recorded."];
        setFeedback({ type: "success", title, message });
        feedbackTimerRef.current = window.setTimeout(() => setFeedback(null), 3200);
      }
      return result ?? true;
    } catch (caught) {
      if (action.type !== "partner:availability") scheduleWorkspaceRefresh(0);
      const message = getErrorMessage(caught);
      if (caught.partialSave) {
        const title = caught.partialSaveRecord === "Lab results"
          ? "Results released; attachment upload incomplete"
          : `${caught.partialSaveRecord || "Record"} saved; attachment upload incomplete`;
        setFeedback({ type: "error", title, message });
        return true;
      }
      setFeedback({ type: "error", title: "Couldn’t complete that action", message });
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
  if (currentPath === "/") {
    return <AppChunkBoundary fallback={<AppChunkError theme={theme} />}><Suspense fallback={<AppChunkLoading theme={theme} />}><PublicLanding theme={theme} setTheme={setTheme} /></Suspense></AppChunkBoundary>;
  }
  if (!isKnownPath) {
    return (
      <div className="cl" data-theme={theme}>
        <Notice title="Portal link required" theme={theme} setTheme={setTheme}>
          This address does not open a RoseHeal workspace. Use the exact portal link provided for your account.
        </Notice>
      </div>
    );
  }
  if (activeClientState?.error) {
    return <Notice title="Secure connection could not load" theme={theme} setTheme={setTheme}>{activeClientState.error}</Notice>;
  }
  if (clientLoading && cachedProfile && cachedWorkspace && cacheReadDone) {
    return <CachedWorkspaceView role={role} profile={cachedProfile} workspace={cachedWorkspace} />;
  }
  if (clientLoading && (isAdminRoute || sessionUser || profile) && !cachedWorkspace) return <AppChunkLoading theme={theme} />;
  if (loading && sessionUser && !cachedWorkspace) return <AppChunkLoading theme={theme} />;
  if (!clientLoading && !client && !(currentPath === "/partners" && !role)) {
    return <Notice title="Connect RoseHeal to Supabase" theme={theme} setTheme={setTheme}>
      No live authentication or database is configured. Add the project URL and publishable key from your Supabase project to a local <code>.env.local</code> file, then apply the SQL migration before inviting users. Never put a service-role key in the browser app.
    </Notice>;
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
      onRequestAccess={requestPartnerAccess}
      requestAccessBusy={partnerAccessRequestBusy}
      requestAlreadySent={partnerAccessRequestStatus === "pending"}
    >{partnerAccessRequestStatus === "pending"
      ? "Your request is waiting for RoseHeal administrators to review. Check access again after they respond."
      : "This sign-in has no partner workspace yet. Send an access request to RoseHeal administrators to be reviewed."}</Notice></div>;
  }
  if (isAdminRoute) {
    return <AppChunkBoundary fallback={<AppChunkError theme={theme} />}><Suspense fallback={<AppChunkLoading theme={theme} />}><AdminDashboard client={client} user={sessionUser} context={adminContext} error={error} theme={theme} setTheme={setTheme} onSignOut={signOut} /></Suspense></AppChunkBoundary>;
  }
  if (sessionUser && profile && profile.verification_status === "pending" && profile.role !== "doctor") {
    return <div className="cl" data-theme={theme}><Notice title="Partner access pending" theme={theme} setTheme={setTheme} onSignOut={signOut} onCheck={refreshPendingProfile} checking={pendingChecking} error={pendingError || error}>Your partner account is awaiting activation by a RoseHeal administrator. Once active, you can open your workspace and optionally enable extra security in Profile settings.</Notice></div>;
  }
  if (sessionUser && profile && step === "mfa") return <div className="cl" data-theme={theme}><AppChunkBoundary fallback={<AppChunkError theme={theme} />}><Suspense fallback={<WorkspaceLoading />}><MfaChallenge client={client} onVerified={async () => { await refreshWorkspace(true); setStep("account"); }} onSignOut={signOut} externalError={error} theme={theme} setTheme={setTheme} /></Suspense></AppChunkBoundary></div>;
  if (sessionUser && profile && profile.verification_status === "suspended") {
    return <div className="cl" data-theme={theme}><Notice title="Account access is suspended" theme={theme} setTheme={setTheme} onSignOut={signOut} error={error}>Contact your RoseHeal administrator for assistance.</Notice></div>;
  }
  if (sessionUser && profile && (
    profile.verification_status === "active"
    || (profile.role === "doctor" && profile.verification_status === "pending")
  )) {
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
        <Shell role={profile.role} sec={sec} setSec={setSec} user={user} theme={theme} setTheme={setTheme} exit={signOut} badges={badges} authError={error} onRetryAccount={accountCheckError ? retryAccountCheck : null} client={client} authUserId={sessionUser.id}>
          {workspaceLoading && !cachedWorkspace ? <WorkspaceLoading /> : <AppChunkBoundary fallback={<p className="workspace-error" role="alert">This workspace screen could not load. Check your connection and <button className="lnk" onClick={() => window.location.reload()}>reload RoseHeal</button>.</p>}>
            <Suspense fallback={<WorkspaceLoading />}>
              {workspaceError && <p className="workspace-error" role="alert">{workspaceError} <button className="lnk" onClick={() => refreshWorkspace(true)}>Reload workspace</button></p>}
              {sec === "wallet"
                ? <DoctorWallet client={client} verificationStatus={profile.verification_status} />
                : sec === "dashboard"
                  ? <DoctorDashboard client={client} />
                  : sec === "profile"
                    ? <Profile role={profile.role} user={user} setUser={updateProfile} onSecurityMethodChange={updateSecurityMethod} theme={theme} setTheme={setTheme} client={client} authUserId={sessionUser.id} />
                    : <Screen sec={sec} s={workspace} dispatch={dispatch} client={client} user={user} authUserId={sessionUser.id} theme={theme} setSec={setSec} setBadges={setBadges} actionError={actionError} />}
            </Suspense>
          </AppChunkBoundary>}
        </Shell>
        <NetworkStatusBanner offline={networkOffline} />
        <FeedbackDialog feedback={feedback} onClose={() => setFeedback(null)} />
      </div>
    );
  }

  return (
    <div className="cl" data-theme={theme}>
      <AppChunkBoundary fallback={<AppChunkError theme={theme} />}>
        <Suspense fallback={<AppChunkLoading theme={theme} />}>
          <AuthFlow
            step={step}
            role={ROLES.find((item) => item.key === role)}
            allowedRoles={allowedRoles}
            error={error}
            checking={busy}
            authReady={!clientLoading}
            theme={theme}
            setTheme={setTheme}
            client={client}
            onSelectRole={selectRole}
            onBackToRoles={() => { setRole(null); setStep("role"); setError(""); }}
            onUseDifferentId={() => { setStep("role"); setRole(null); setError(""); }}
            onSignIn={signIn}
            onPasswordSignIn={signInWithPassword}
          />
        </Suspense>
      </AppChunkBoundary>
    </div>
  );
}
