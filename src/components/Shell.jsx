import { useCallback, useEffect, useRef, useState } from "react";
import { NAVS, ROLES } from "../data/config.js";
import { Avatar, Field, Icon } from "./ui.jsx";
import { getProfileAvatarUrl, uploadProfileAvatar } from "../data/profile.js";
import { markAllNotificationsRead, saveNotificationPreference } from "../data/notifications.js";
import SecuritySettings from "../features/SecuritySettings.jsx";
import WorkspaceLinks from "./WorkspaceLinks.jsx";
import NotificationInbox from "./NotificationInbox.jsx";

export function Shell({ role, sec, setSec, user, theme, setTheme, exit, badges, authError, client, authUserId, children }) {
  const items = NAVS[role]; const R = ROLES.find((r) => r.key === role); const [menu, setMenu] = useState(false);
  const [avatarUrl, setAvatarUrl] = useState("");
  const [notifications, setNotifications] = useState([]);
  const [notificationsLoading, setNotificationsLoading] = useState(false);
  const [notificationOpen, setNotificationOpen] = useState(false);
  const notificationOpenRef = useRef(false);
  const [notificationError, setNotificationError] = useState("");
  const unreadCount = notifications.filter((item) => !item.read_at).length;
  const title = sec === "profile"
    ? "Profile"
    : sec === "wallet"
      ? "Wallet"
      : sec === "dashboard"
        ? "Dashboard"
        : items.find((i) => i.k === sec)?.l;
  const badge = (k) => (badges[k] > 0 ? <em className="bd">{badges[k]}</em> : null);
  const labels = (i) => (<span className="t"><span className="full">{i.l}</span><span className="short">{i.m}</span></span>);
  const go = (k) => { setSec(k); setMenu(false); };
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
        .select("id, title, body, href, created_at, read_at")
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
    } catch (caught) {
      setNotificationError(caught.message || "Could not load notifications.");
    } finally {
      setNotificationsLoading(false);
    }
  }, [authUserId, client]);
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
      {/* Tablet rail + phone bottom bar. Max five items, profile never in the nav. */}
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
            <div style={{ position: "relative" }}>
              <button className="me" onClick={() => setMenu(!menu)} aria-label="Profile menu" title="Profile" aria-haspopup="menu" aria-expanded={menu}><Avatar name={user.name} cls="sm" src={avatarUrl} /><span className="meT"><b>Profile</b></span></button>
              {menu && (<><div className="ov" onClick={() => setMenu(false)} />
                <div className="menu" role="menu">
                  <div className="mh"><Avatar name={user.name} cls="sm" src={avatarUrl} /><div><b>{user.name}</b><small>{user.roleLabel || R.label} · {user.id}</small></div></div>
                  <WorkspaceLinks client={client} currentPortal={role} />
                  {role === "doctor" && <><button role="menuitem" onClick={() => go("wallet")}><Icon n="wallet" s={18} />Wallet</button><button role="menuitem" onClick={() => go("dashboard")}><Icon n="chart" s={18} />Dashboard</button></>}
                  <button role="menuitem" onClick={() => go("profile")}><Icon n="user" s={18} />Profile</button>
                  <button role="menuitem" className="out" onClick={exit}><Icon n="logout" s={18} />Sign out</button>
                </div></>)}
            </div>
          </div>
        </header>
        <main className="page">{authError && <p className="workspace-error" role="alert">{authError}</p>}{!["home", "msgs", "verify"].includes(sec) && <h1 className="ptitle serif">{title}</h1>}{children}</main>
      </div>
      {notificationOpen && <NotificationInbox
        notifications={notifications}
        loading={notificationsLoading}
        error={notificationError}
        onClose={closeNotifications}
        onRefresh={loadNotifications}
        onMarkRead={markRead}
      />}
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
    <div style={{ maxWidth: 560 }}>
      <form onSubmit={save}>
      <div className="sw"><Avatar name={user.name} cls="lg" src={avatarUrl} /><div><h2 className="serif" style={{ margin: 0, fontSize: 32 }}>{user.name}</h2><span className={"st" + (user.verificationStatus === "active" ? " ok" : " warn")}>{role === "doctor" ? user.verificationStatus === "active" ? "Licence reviewed" : "Licence review pending" : user.verificationStatus === "active" ? "Partner access active" : "Partner access pending"}</span><div className="muted">{user.id} · signed in with {user.provider}</div></div></div>
      {role === "doctor" && <div className="acts"><label className="btn line sm attachment-control">{photoBusy ? "Uploading…" : "Update profile photo"}<input className="attachment-input" type="file" accept="image/jpeg,image/png,image/webp" disabled={photoBusy} onChange={uploadPhoto} /></label></div>}
      {photoError && <p className="attachment-error" role="alert">{photoError}</p>}
      <Field label="Display name"><input className="in" value={name} onChange={(e) => setName(e.target.value)} required /></Field>
      {user.email && <Field label="Account email"><input className="in" value={user.email} readOnly /></Field>}
      {error && <p className="attachment-error" role="alert">{error}</p>}
      <div className="acts"><button className="btn" type="submit" disabled={saving || !name.trim()}>{saving ? "Saving…" : "Save profile"}</button></div>
      </form>
      <SecuritySettings client={client} securityMethod={user.securityMethod} onSecurityMethodChange={onSecurityMethodChange} />
      <h2 className="serif" style={{ fontSize: 24, margin: "30px 0 6px" }}>Notifications</h2>
      <p className="muted">Alerts use general descriptions only. Patient and clinical details are never included in email or browser push.</p>
      <label className="notification-setting"><span><b>Email notifications</b><small>Receive workflow alerts by email.</small></span><input type="checkbox" checked={notificationSettings.email_enabled} disabled={notificationBusy} onChange={(event) => updateNotificationSettings("email", event.target.checked)} /></label>
      <label className="notification-setting"><span><b>Browser push notifications</b><small>Requires browser permission and RoseHeal push setup.</small></span><input type="checkbox" checked={notificationSettings.push_enabled} disabled={notificationBusy} onChange={(event) => updateNotificationSettings("push", event.target.checked)} /></label>
      {notificationStatus && <p role="status" className="muted">{notificationStatus}</p>}
      <span className="lbl">Appearance</span>
      <div className="seg"><button type="button" aria-pressed={theme === "light"} onClick={() => setTheme("light")}>Light</button><button type="button" aria-pressed={theme === "dark"} onClick={() => setTheme("dark")}>Dark</button></div>
    </div>
  );
}
