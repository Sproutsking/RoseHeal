import { useEffect, useRef, useState } from "react";

function NotificationDate({ value }) {
  const date = new Date(value);
  return <time dateTime={date.toISOString()}>{date.toLocaleString()}</time>;
}

export default function NotificationInbox({
  notifications,
  loading,
  error,
  admin = false,
  onClose,
  onRefresh,
  onMarkRead,
}) {
  const [selectedId, setSelectedId] = useState(null);
  const backButton = useRef(null);
  const closeHandler = useRef(onClose);
  const selected = notifications.find((item) => item.id === selectedId);

  useEffect(() => {
    closeHandler.current = onClose;
  }, [onClose]);

  useEffect(() => {
    const previousFocus = document.activeElement;
    backButton.current?.focus();
    const handleKeyDown = (event) => {
      if (event.key === "Escape") {
        closeHandler.current();
        return;
      }
      if (event.key !== "Tab") return;
      const dialog = backButton.current?.closest("[role=dialog]");
      const focusable = dialog?.querySelectorAll("button:not(:disabled), a[href], input:not(:disabled), [tabindex]:not([tabindex='-1'])");
      if (!focusable?.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      if (previousFocus instanceof HTMLElement) previousFocus.focus();
    };
  }, []);

  const openNotification = async (item) => {
    if (item.read_at || await onMarkRead(item)) setSelectedId(item.id);
  };

  return (
    <div className={`notification-screen${admin ? " admin" : ""}`}>
      <section className="notification-inbox" role="dialog" aria-modal="true" aria-labelledby="notification-inbox-title">
        <header className="notification-inbox-header">
          <button ref={backButton} type="button" className="notification-back" onClick={selected ? () => setSelectedId(null) : onClose} aria-label={selected ? "Back to notifications" : "Back to workspace"}>
            <span aria-hidden="true">←</span><span>{selected ? "Notifications" : "Back to workspace"}</span>
          </button>
          <div className="notification-inbox-heading">
            <h1 id="notification-inbox-title">{selected ? "Notification" : "Notifications"}</h1>
            <p>{selected ? "Notification details" : "Updates for your RoseHeal workspace"}</p>
          </div>
          {!selected && <button type="button" className="notification-refresh" onClick={onRefresh} disabled={loading}>{loading ? "Refreshing…" : "Refresh"}</button>}
        </header>
        {error && <p className="notification-inbox-error" role="alert">{error}</p>}
        <div className="notification-inbox-body" aria-live="polite">
          {selected ? (
            <article className="notification-detail">
              <span className="notification-detail-kind">RoseHeal update</span>
              <h2>{selected.title}</h2>
              <p>{selected.body}</p>
              <NotificationDate value={selected.created_at} />
              <button type="button" className="btn line" onClick={onClose}>Return to workspace</button>
            </article>
          ) : loading && notifications.length === 0 ? (
            <p className="notification-inbox-empty" role="status">Loading your notifications…</p>
          ) : notifications.length === 0 ? (
            <div className="notification-inbox-empty"><strong>You’re all caught up</strong><span>New workspace updates will appear here.</span></div>
          ) : (
            <div className="notification-inbox-list">
              {notifications.map((item) => (
                <button type="button" key={item.id} className={`notification-inbox-item${item.read_at ? "" : " unread"}`} onClick={() => openNotification(item)}>
                  <span className="notification-inbox-dot" aria-hidden="true" />
                  <span className="notification-inbox-copy"><b>{item.title}</b><span>{item.body}</span><NotificationDate value={item.created_at} /></span>
                  <span className="notification-inbox-chevron" aria-hidden="true">›</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
