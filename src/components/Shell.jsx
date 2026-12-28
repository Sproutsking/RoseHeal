import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { NAVS, ROLES } from "../data/config.js";
import { Avatar, Field, Icon, ToggleRow } from "./ui.jsx";
import { getProfileAvatarUrl, uploadProfileAvatar } from "../data/profile.js";
import { markAllNotificationsRead, saveNotificationPreference } from "../data/notifications.js";
import SecuritySettings from "../features/SecuritySettings.jsx";
import WorkspaceLinks from "./WorkspaceLinks.jsx";
import NotificationInbox from "./NotificationInbox.jsx";
import DoctorReferralLink from "./DoctorReferralLink.jsx";
import LinkedAccounts from "./LinkedAccounts.jsx";

export function Shell({ role, sec, setSec, user, theme, setTheme, exit, badges, authError, onRetryAccount, client, authUserId, children }) {
  const items = NAVS[role]; const R = ROLES.find((r) => r.key === role); const [menu, setMenu] = useState(false);
  const [menuPosition, setMenuPosition] = useState(null);
  const profileButtonRef = useRef(null);
  const [avatarUrl, setAvatarUrl] = useState("");
  const [notifications, setNotifications] = useState([]);
  const [notificationsLoading, setNotificationsLoading] = useState(false);
  const [notificationOpen, setNotificationOpen] = useState(false);
  const notificationOpenRef = useRef(false);
  const [notificationError, setNotificationError] = useState("");
  const [verificationToast, setVerificationToast] = useState(null);
  const shownVerificationIdsRef = useRef(new Set());
  const unreadCount = notifications.filter((item) => !item.read_at).length;
  const title = sec === "profile"
    ? "Profile"
    : sec === "wallet"
      ? "Wallet"
      : sec === "dashboard"
        ? "Dashboard"
        : items.find((i) => i.k === sec)?.l;
  const badge = (k) => (Number(badges[k]) > 0 ? <em className="bd">{badges[k] > 99 ? "99+" : badges[k]}</em> : null);
  const labels = (i) => (<span className="t"><span className="full">{i.l}</span><span className="short">{i.m}</span></span>);
  const go = (k) => { setSec(k); setMenu(false); };
  const toggleProfileMenu = () => {
    if (menu) {
      setMenu(false);
      return;
    }
    const bounds = profileButtonRef.current?.getBoundingClientRect();
    if (bounds) setMenuPosition({ top: bounds.bottom + 8, right: Math.max(16, window.innerWidth - bounds.right) });
    setMenu(true);
  };
  useEffect(() => {
    if (!menu) return undefined;
    const updateMenuPosition = () => {
      const bounds = profileButtonRef.current?.getBoundingClientRect();
      if (bounds) setMenuPosition({ top: bounds.bottom + 8, right: Math.max(16, window.innerWidth - bounds.right) });
    };
    const closeOnEscape = (event) => {
      if (event.key === "Escape") setMenu(false);
    };
    window.addEventListener("resize", updateMenuPosition);
    window.addEventListener("scroll", updateMenuPosition, true);
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      window.removeEventListener("resize", updateMenuPosition);
      window.removeEventListener("scroll", updateMenuPosition, true);
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [menu]);
  useEffect(() => {
    let active = true;
    getProfileAvatarUrl(client, user.avatarPath).then((url) => {
      if (active) setAvatarUrl(url);
    }).catch((error) => {
      if (active) console.error("Could not load profile photo:", error);
    });
    return () => { active = false; };
  }, [client, user.avatarPath]);
  const loadNotifications = useCallback(async () => {
    setNotificationsLoading(true);
    try {
      const { data, error } = await client.from("user_notifications")
        .select("id, event_type, title, body, href, created_at, read_at")
        .order("created_at", { ascending: false }).limit(20);
      if (error) throw error;
      let nextNotifications = data || [];
      if (notificationOpenRef.current && nextNotifications.some((item) => !item.read_at)) {
        const readAt = new Date().toISOString();
        await markAllNotificationsRead(client, authUserId, readAt);
        nextNotifications = nextNotifications.map((item) => item.read_at ? item : { ...item, read_at: readAt });
      }
      setNotificationError("");
      setNotifications(nextNotifications);
      const approvalNotice = nextNotifications.find((item) =>
        item.event_type === "doctor_verified"
        && !item.read_at
        && !shownVerificationIdsRef.current.has(item.id));
      if (approvalNotice) {
        shownVerificationIdsRef.current.add(approvalNotice.id);
        setVerificationToast(approvalNotice);
      }
    } catch (caught) {
      setNotificationError(caught.message || "Could not load notifications.");
    } finally {
      setNotificationsLoading(false);
    }
  }, [authUserId, client]);
  useEffect(() => {
    if (!verificationToast) return undefined;
    const timer = window.setTimeout(() => setVerificationToast(null), 8000);
    return () => window.clearTimeout(timer);
  }, [verificationToast]);
  useEffect(() => {
    loadNotifications();
    const channel = client.channel(`notifications:${authUserId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "user_notifications", filter: `user_id=eq.${authUserId}` }, loadNotifications)
      .subscribe((status) => {
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          setNotificationError("Live notifications are unavailable. Refresh to check for updates.");
        }
      });
    return () => { client.removeChannel(channel); };
  }, [authUserId, client, loadNotifications]);
  const markRead = async (item) => {
    if (item.read_at) return true;
    const readAt = new Date().toISOString();
    const { error } = await client.from("user_notifications").update({ read_at: readAt }).eq("id", item.id);
    if (error) {
      setNotificationError(error.message);
      return false;
    }
    setNotifications((current) => current.map((notification) => notification.id === item.id ? { ...notification, read_at: readAt } : notification));
    return true;
  };
  const openNotifications = async () => {
    notificationOpenRef.current = true;
    setNotificationOpen(true);
    setMenu(false);
    try {
      const readAt = new Date().toISOString();
      await markAllNotificationsRead(client, authUserId, readAt);
      setNotifications((current) => current.map((item) => item.read_at ? item : { ...item, read_at: readAt }));
      setNotificationError("");
    } catch (caught) {
      setNotificationError(caught.message || "Could not mark notifications as read.");
    }
  };
  const closeNotifications = () => {
    notificationOpenRef.current = false;
    setNotificationOpen(false);
  };
  return (
    <div className={`app app-${role}`} data-role={role}>
      {/* Tablet rail + phone bottom bar. Profile never appears in the nav. */}
      <aside className="side">
        <div className="brandwrap"><span className="mark" /><span className="brandname">RoseHeal</span></div>
        <nav className="nav" aria-label="Main">
          {items.map((i) => (<button key={i.k} className="nv" title={i.l} aria-current={sec === i.k ? "page" : undefined} onClick={() => go(i.k)}><span className="ib"><Icon n={i.i} /></span>{labels(i)}{badge(i.k)}</button>))}
        </nav>
      </aside>
      <div className="main">
        <header className="top">
          <div className="brandD"><span className="mark" />RoseHeal</div>
          <div className="ttl"><span className="mark" /><h1 className="serif">{title}</h1></div>
          {/* Laptop + desktop: navigation moves into the header as a centred pill bar. */}
          <nav className="tnav" aria-label="Main">
            {items.map((i) => (<button key={i.k} className="tn" aria-current={sec === i.k ? "page" : undefined} onClick={() => go(i.k)}><Icon n={i.i} s={18} />{labels(i)}{badge(i.k)}</button>))}
          </nav>
          <div className="tools">
            <button className="ic" onClick={() => setTheme(theme === "light" ? "dark" : "light")} aria-label="Switch theme"><Icon n={theme === "light" ? "moon" : "sun"} /></button>
            <div className="notification-wrap">
              <button className="ic notification-button" aria-label={`Notifications${unreadCount ? `, ${unreadCount} unread` : ""}`} aria-expanded={notificationOpen} onClick={openNotifications}><Icon n="bell" />{unreadCount > 0 && <em>{unreadCount > 99 ? "99+" : unreadCount}</em>}</button>
            </div>
            <div>
              <button ref={profileButtonRef} className="me" onClick={toggleProfileMenu} aria-label={`Profile menu, ${user.name}`} title="Profile" aria-haspopup="menu" aria-expanded={menu}><Avatar name={user.name} cls="sm" src={avatarUrl} /></button>
              {menu && menuPosition && createPortal(<>
                <div className={`workspace-menu-theme cl app-${role}`} data-theme={theme}>
                  <div className="ov workspace-menu-overlay" onClick={() => setMenu(false)} />
                  <div className="menu workspace-menu-portal" role="menu" style={menuPosition}>
                    <div className="mh"><Avatar name={user.name} cls="sm" src={avatarUrl} /><div><b>{user.name}</b><small>{user.roleLabel || R.label} · {user.id}</small></div></div>
                    <WorkspaceLinks client={client} currentPortal={role} />
                    {role === "doctor" && <><DoctorReferralLink client={client} /><button role="menuitem" onClick={() => go("wallet")}><Icon n="wallet" s={18} />Wallet</button><button role="menuitem" onClick={() => go("dashboard")}><Icon n="chart" s={18} />Dashboard</button></>}
                    <button role="menuitem" onClick={() => go("profile")}><Icon n="user" s={18} />Profile</button>
                    <button role="menuitem" className="out signout-button" onClick={exit}><Icon n="logout" s={18} />Sign out</button>
                  </div>
                </div>
              </>, document.body)}
            </div>
          </div>
        </header>
        <main className="page">{authError && <p className="workspace-error" role="alert">{authError} {onRetryAccount && <button className="lnk" onClick={onRetryAccount}>Retry access check</button>}</p>}{!["home", "msgs", "verify"].includes(sec) && <h1 className="ptitle serif">{title}</h1>}{children}</main>
      </div>
      {notificationOpen && <NotificationInbox
        notifications={notifications}
        loading={notificationsLoading}
        error={notificationError}
        onClose={closeNotifications}
        onRefresh={loadNotifications}
        onMarkRead={markRead}
      />}
      {verificationToast && <div className="verification-toast" role="status" aria-live="polite">
        <span className="verification-toast-icon"><Icon n="check" s={18} /></span>
        <div><b>{verificationToast.title}</b><p>{verificationToast.body}</p></div>
        <button type="button" aria-label="Dismiss approval notification" onClick={() => setVerificationToast(null)}>×</button>
      </div>}
    </div>
  );
}

export function Profile({ role, user, setUser, onSecurityMethodChange, theme, setTheme, client, authUserId }) {
  const [name, setName] = useState(user.name);
  const [avatarUrl, setAvatarUrl] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [photoError, setPhotoError] = useState("");
  const [photoBusy, setPhotoBusy] = useState(false);
  const [notificationSettings, setNotificationSettings] = useState({ email_enabled: false, push_enabled: false });
  const [notificationBusy, setNotificationBusy] = useState(false);
  const [notificationStatus, setNotificationStatus] = useState("");
  useEffect(() => {
    let active = true;
    client.from("notification_preferences").select("email_enabled, push_enabled").eq("user_id", authUserId).maybeSingle()
      .then(({ data, error: settingsError }) => {
        if (settingsError) throw settingsError;
        if (active && data) setNotificationSettings(data);
      }).catch((caught) => {
        if (active) setNotificationStatus(caught.message || "Could not load notification preferences.");
      });
    return () => { active = false; };
  }, [authUserId, client]);
  useEffect(() => {
    let active = true;
    getProfileAvatarUrl(client, user.avatarPath).then((url) => {
      if (active) setAvatarUrl(url);
    }).catch((caught) => {
      if (active) setPhotoError(caught.message || "Could not load the profile photo.");
    });
    return () => { active = false; };
  }, [client, user.avatarPath]);
  const save = async (event) => {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      const saved = await setUser({ ...user, name });
      if (!saved) setError("Profile could not be saved.");
    } finally {
      setSaving(false);
    }
  };
  const uploadPhoto = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setPhotoBusy(true);
    setPhotoError("");
    try {
      const avatarPath = await uploadProfileAvatar(client, "doctor", authUserId, file);
      const saved = await setUser({ ...user, name, avatarPath });
      if (!saved) throw new Error("The photo uploaded, but your profile could not be updated.");
      setAvatarUrl(await getProfileAvatarUrl(client, avatarPath));
    } catch (caught) {
      setPhotoError(caught.message || "Could not upload the profile photo.");
    } finally {
      setPhotoBusy(false);
    }
  };
  const updateNotificationSettings = async (channel, enabled) => {
    setNotificationBusy(true);
    setNotificationStatus("");
    try {
      const next = await saveNotificationPreference(client, authUserId, channel, enabled, notificationSettings);
      setNotificationSettings(next);
      setNotificationStatus("Notification preferences saved.");
    } catch (caught) {
      setNotificationStatus(caught.message || "Could not update notification preferences.");
    } finally {
      setNotificationBusy(false);
    }
  };
  return (
    <div className="profile-page">
      <section className="profile-hero">
        <div className="profile-identity">
          <Avatar name={user.name} cls="lg" src={avatarUrl} />
          <div>
            <span className="eyebrow">ACCOUNT PROFILE</span>
            <h2 className="serif">{user.name}</h2>
            <span className={"st" + (user.verificationStatus === "active" ? " ok" : " warn")}>{role === "doctor" ? user.verificationStatus === "active" ? "Licence reviewed" : "Licence review pending" : user.verificationStatus === "active" ? "Partner access active" : "Partner access pending"}</span>
          </div>
        </div>
        <div className="profile-hero-meta">
          <span>{user.roleLabel || role}</span>
          <small>{user.id} · {user.provider}</small>
        </div>
      </section>
      <div className="profile-grid">
        <form className="profile-card profile-editor" onSubmit={save}>
          <div className="profile-card-heading"><span className="eyebrow">PERSONAL DETAILS</span><h3>Profile settings</h3></div>
          {role === "doctor" && <label className="btn line sm attachment-control profile-photo-action">{photoBusy ? "Uploading…" : "Update profile photo"}<input className="attachment-input" type="file" accept="image/jpeg,image/png,image/webp" disabled={photoBusy} onChange={uploadPhoto} /></label>}
          {photoError && <p className="attachment-error" role="alert">{photoError}</p>}
          <Field label="Display name"><input className="in" value={name} onChange={(e) => setName(e.target.value)} required /></Field>
          {user.email && <Field label="Account email"><input className="in" value={user.email} readOnly /></Field>}
          {error && <p className="attachment-error" role="alert">{error}</p>}
          <button className="btn" type="submit" disabled={saving || !name.trim()}>{saving ? "Saving…" : "Save profile"}</button>
        </form>
        <section className="profile-card profile-account">
          <div className="profile-card-heading"><span className="eyebrow">ACCOUNT</span><h3>Workspace identity</h3></div>
          <div className="profile-account-grid">
            <div><span>Role</span><b>{user.roleLabel || role}</b></div>
            <div><span>Sign-in method</span><b>{user.provider}</b></div>
            <div><span>Account ID</span><code>{user.id}</code></div>
          </div>
        </section>
        <section className="profile-card profile-linked-accounts"><LinkedAccounts client={client} authUserId={authUserId} /></section>
        <section className="profile-card profile-security"><SecuritySettings client={client} securityMethod={user.securityMethod} onSecurityMethodChange={onSecurityMethodChange} /></section>
        <section className="profile-card profile-notifications">
          <div className="profile-card-heading"><span className="eyebrow">NOTIFICATIONS</span><h3>Alerts</h3></div>
          <ToggleRow className="notification-setting" label="Email notifications" description="Workflow alerts by email." checked={notificationSettings.email_enabled} disabled={notificationBusy} onChange={(value) => updateNotificationSettings("email", value)} />
          <ToggleRow className="notification-setting" label="Browser push" description="Browser permission required." checked={notificationSettings.push_enabled} disabled={notificationBusy} onChange={(value) => updateNotificationSettings("push", value)} />
          {notificationStatus && <p role="status" className="muted">{notificationStatus}</p>}
        </section>
        <section className="profile-card profile-appearance">
          <div className="profile-card-heading"><span className="eyebrow">APPEARANCE</span><h3>Theme</h3></div>
          <div className="seg"><button type="button" aria-pressed={theme === "light"} onClick={() => setTheme("light")}>Light</button><button type="button" aria-pressed={theme === "dark"} onClick={() => setTheme("dark")}>Dark</button></div>
        </section>
      </div>
    </div>
  );
}
