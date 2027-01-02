import { Fragment, useState, useEffect, useRef, useId } from "react";
import { createPortal } from "react-dom";
import { now, P, ROLES, RX_STATUS, STATUS, STEPS } from "../data/config.js";
import { parseWorkflowMessage, serializeReplyMessage, serializeWorkflowMessage, workflowMessagePreview } from "../data/workflowMessages.js";
import { ChatAttachmentButton, ChatPendingAttachments, MAX_CHAT_ATTACHMENTS, MessageMedia, prepareChatAttachments } from "./MessageMedia.jsx";

const messageText = (value) => {
  if (typeof value !== "string") return "Message content unavailable";
  const parsed = parseWorkflowMessage(value);
  return parsed ? parsed.body || parsed.quote || workflowMessagePreview(value) : value;
};
const messageDayLabel = (value) => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Date unavailable";
  const today = new Date();
  const messageDay = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
  const currentDay = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  const difference = Math.round((currentDay - messageDay) / 86400000);
  if (difference === 0) return "Today";
  if (difference === 1) return "Yesterday";
  if (difference > 1 && difference < 7) return date.toLocaleDateString([], { weekday: "long" });
  return date.toLocaleDateString([], { year: "numeric", month: "short", day: "numeric" });
};

export const Icon = ({ n, s = 20 }) => (<svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={P[n]} /></svg>);
export function ThemeToggle({ theme, setTheme, className = "" }) {
  return <button type="button" className={`ic theme-toggle ${className}`.trim()} onClick={() => setTheme(theme === "light" ? "dark" : "light")} aria-label={`Switch to ${theme === "light" ? "dark" : "light"} theme`} title={`Switch to ${theme === "light" ? "dark" : "light"} theme`}><Icon n={theme === "light" ? "moon" : "sun"} /></button>;
}
export function NetworkStatusBanner({ offline }) {
  return offline ? <div className="network-status-banner" role="status" aria-live="polite">
    <span className="network-status-indicator" aria-hidden="true" />
    <b>Connection lost</b>
    <span>Your updates may not save. We’ll reconnect automatically.</span>
  </div> : null;
}
export function FeedbackDialog({ feedback, onClose }) {
  useEffect(() => {
    if (!feedback || feedback.type === "success") return undefined;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const closeOnEscape = (event) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [feedback, onClose]);
  if (!feedback) return null;
  if (feedback.type === "success") return <div className="success-toast" role="status" aria-live="polite">
    <span className="success-toast-icon"><Icon n="check" s={17} /></span>
    <span><b>{feedback.title}</b><small>{feedback.message}</small></span>
    <button type="button" className="success-toast-close" aria-label="Dismiss confirmation" onClick={onClose}>×</button>
  </div>;
  return <div className="feedback-scrim" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <section className="feedback-dialog" role="alertdialog" aria-modal="true" aria-labelledby="feedback-dialog-title" aria-describedby="feedback-dialog-message">
      <span className="feedback-dialog-icon"><Icon n="x" s={20} /></span>
      <h2 className="serif" id="feedback-dialog-title">{feedback.title}</h2>
      <p id="feedback-dialog-message">{feedback.message}</p>
      <button type="button" className="btn wide" autoFocus onClick={onClose}>Okay</button>
    </section>
  </div>;
}

export const AuthIcon = ({ provider }) => {
  if (provider === "Google") return <svg viewBox="0 0 24 24" aria-hidden="true"><path fill="#4285F4" d="M21.8 12.2c0-.7-.1-1.4-.2-2H12v3.8h5.5a4.7 4.7 0 0 1-2 3.1v2.5h3.2c1.9-1.8 3.1-4.3 3.1-7.4Z" /><path fill="#34A853" d="M12 22c2.7 0 5-.9 6.7-2.4l-3.2-2.5c-.9.6-2 1-3.5 1-2.7 0-5-1.8-5.8-4.2H3v2.6A10 10 0 0 0 12 22Z" /><path fill="#FBBC05" d="M6.2 13.9a6 6 0 0 1 0-3.8V7.5H3a10 10 0 0 0 0 9l3.2-2.6Z" /><path fill="#EA4335" d="M12 5.9c1.5 0 2.8.5 3.8 1.5l2.8-2.8C17 3 14.7 2 12 2a10 10 0 0 0-9 5.5l3.2 2.6c.8-2.4 3.1-4.2 5.8-4.2Z" /></svg>;
  if (provider === "Apple") return <svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M16.8 12.7c0-2.3 1.9-3.4 2-3.5a4.4 4.4 0 0 0-3.5-1.9c-1.5-.2-2.9.9-3.6.9-.8 0-1.9-.9-3.2-.9A4.7 4.7 0 0 0 4.6 9.7c-1.8 3.1-.5 7.7 1.3 10.2.9 1.2 1.9 2.5 3.3 2.4 1.3-.1 1.8-.8 3.3-.8 1.5 0 2 .8 3.3.8 1.4 0 2.3-1.2 3.2-2.5a10 10 0 0 0 1.5-2.9 4.3 4.3 0 0 1-2.7-4.2Zm-2.4-7c.7-.9 1.2-2.1 1.1-3.3-1.1.1-2.4.7-3.1 1.6-.7.8-1.3 2-1.1 3.2 1.2.1 2.4-.6 3.1-1.5Z" /></svg>;
  return <svg viewBox="0 0 24 24" aria-hidden="true"><path fill="#F35325" d="M2 2h9.5v9.5H2z" /><path fill="#81BC06" d="M12.5 2H22v9.5h-9.5z" /><path fill="#05A6F0" d="M2 12.5h9.5V22H2z" /><path fill="#FFBA08" d="M12.5 12.5H22V22h-9.5z" /></svg>;
};

export const Field = ({ label, children }) => (<label><span className="lbl">{label}</span>{children}</label>);
export const Toggle = ({ checked, onChange, disabled = false, label, compact = false, describedBy }) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={label}
    aria-describedby={describedBy}
    disabled={disabled}
    className={`premium-toggle${checked ? " on" : ""}${compact ? " compact" : ""}`}
    onClick={() => onChange(!checked)}
  >
    <span><i /></span>
  </button>
);
export const ToggleRow = ({ checked, onChange, disabled = false, label, description, stateLabel, compact = false, className = "" }) => {
  const descriptionId = useId();
  return (
    <div className={`toggle-row${compact ? " compact" : ""}${className ? ` ${className}` : ""}`}>
      <span className="toggle-row-copy">
        <span className="toggle-row-label">{label}</span>
        {description && <span className="toggle-row-description" id={descriptionId}>{description}</span>}
      </span>
      <span className="toggle-row-control">
        {stateLabel && <span className="toggle-row-state" aria-hidden="true">{stateLabel}</span>}
        <Toggle checked={checked} onChange={onChange} disabled={disabled} label={label} compact={compact} describedBy={description ? descriptionId : undefined} />
      </span>
    </div>
  );
};
export function Avatar({ name = "", cls = "", src = "" }) {
  const [imageFailed, setImageFailed] = useState(false);
  useEffect(() => setImageFailed(false), [src]);
  const initials = String(name).split(" ").filter((word) => !/^dr\.?$/i.test(word)).map((word) => word[0]).slice(0, 2).join("");
  return <span className={"av " + cls}>{src && !imageFailed ? <img src={src} alt="" onError={() => setImageFailed(true)} /> : initials}</span>;
}
export const Journey = ({ n, steps = STEPS }) => {
  const count = steps.length;
  const stage = Math.max(0, Math.min(n, count - 1));
  const progress = count > 1 ? stage / (count - 1) * (100 - 100 / count) : 0;
  return <div className="jr" style={{ "--steps": count, "--step-inset": `${50 / count}%`, "--progress-width": `${progress}%` }}>
    {steps.map((step, index) => <div key={step} className={"js" + (index < stage ? " done" : "") + (index === stage ? " cur" : "")}><i /><span>{step}</span></div>)}
  </div>;
};
export function WorkflowTimeline({ events = [], onMessage, onAddLab, onAddPrescription }) {
  if (!events.length) return null;
  return (
    <ol className="workflow-timeline" aria-label="Request activity">
      {events.map((event) => {
        const statusLabel = STATUS[event.status] || RX_STATUS[event.status] || event.status;
        const heading = event.event_type === "baseline"
          ? "Tracking started"
          : event.event_type === "request_created" || event.event_type === "prescription_created"
            ? "Request created"
            : `Status: ${statusLabel}`;
        const date = new Date(event.created_at);
        const dateLabel = Number.isNaN(date.getTime()) ? "Time unavailable" : date.toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
        return <li key={event.id} id={event.id ? `workflow-event-${event.id}` : undefined} data-workflow-event-status={event.status || undefined}>
          <details className="workflow-timeline-actions">
            <summary className="workflow-timeline-marker" aria-label={`Actions for ${statusLabel}`} />
            <div className="workflow-timeline-menu" aria-label={`Actions for ${statusLabel}`}>
              {onAddLab && <button type="button" aria-label="Create a lab request" title="New lab request" onClick={() => onAddLab(event)}><Icon n="flask" s={16} /></button>}
              {onAddPrescription && <button type="button" aria-label="Create a prescription" title="New prescription" onClick={() => onAddPrescription(event)}><Icon n="pill" s={16} /></button>}
              {onMessage && <button type="button" aria-label="Comment on this update" title="Comment" onClick={() => onMessage(event)}><Icon n="chat" s={16} /></button>}
            </div>
          </details>
          <div className="workflow-timeline-copy"><b>{heading}</b><time dateTime={event.created_at}>{dateLabel}</time>{event.detail && <p>{event.detail}</p>}</div>
        </li>;
      })}
    </ol>
  );
}
export function Sheet({ title, onClose, children, className = "" }) {
  const titleId = useId();
  const [portalTarget, setPortalTarget] = useState(null);
  const [dragY, setDragY] = useState(0);
  const dragStart = useRef(null);
  const dragOffset = useRef(0);
  useEffect(() => {
    setPortalTarget(document.querySelector(".cl[data-theme]") || document.body);
  }, []);
  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const keydown = (event) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", keydown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", keydown);
    };
  }, [onClose]);
  if (!portalTarget) return null;
  const startDrag = (event) => {
    dragStart.current = event.touches[0]?.clientY ?? null;
  };
  const moveDrag = (event) => {
    if (dragStart.current === null) return;
    dragOffset.current = Math.max(0, event.touches[0].clientY - dragStart.current);
    setDragY(dragOffset.current);
  };
  const endDrag = () => {
    if (dragOffset.current > 110) onClose();
    dragStart.current = null;
    dragOffset.current = 0;
    setDragY(0);
  };
  return createPortal(
    <>
      <div className="scrim" onClick={onClose} />
      <aside className={`sheet${className ? ` ${className}` : ""}`} role="dialog" aria-modal="true" aria-labelledby={titleId} style={{ "--sheet-drag-y": `${dragY}px` }}>
        <div className="sheet-drag-handle" onTouchStart={startDrag} onTouchMove={moveDrag} onTouchEnd={endDrag} onTouchCancel={endDrag} aria-hidden="true"><i /></div>
        <div className="sh">
          <button type="button" className="ic sheet-back" onClick={onClose} aria-label="Back"><Icon n="back" /></button>
          <h2 className="serif" id={titleId}>{title}</h2>
          <button type="button" className="ic sheet-close" onClick={onClose} aria-label="Close"><Icon n="x" /></button>
        </div>
        <div className="sheet-content">{children}</div>
      </aside>
    </>,
    portalTarget,
  );
}
export function MessageActionable({ own = false, text, onReply, onEdit, onDelete, className = "", children }) {
  const [open, setOpen] = useState(false);
  const [feedback, setFeedback] = useState("");
  const rowRef = useRef(null);
  const triggerRef = useRef(null);
  const menuRef = useRef(null);
  const [menuPosition, setMenuPosition] = useState(null);
  const holdRef = useRef(null);
  const feedbackRef = useRef(null);
  const clearHold = () => {
    if (holdRef.current) window.clearTimeout(holdRef.current);
    holdRef.current = null;
  };
  useEffect(() => () => {
    clearHold();
    if (feedbackRef.current) window.clearTimeout(feedbackRef.current);
  }, []);
  useEffect(() => {
    if (!open) return undefined;
    const positionMenu = () => {
      const trigger = triggerRef.current?.getBoundingClientRect();
      const menu = menuRef.current?.getBoundingClientRect();
      if (!trigger || !menu) return;
      const gap = 6;
      const preferred = own ? trigger.left - menu.width - gap : trigger.right + gap;
      const alternate = own ? trigger.right + gap : trigger.left - menu.width - gap;
      const left = Math.max(8, Math.min(window.innerWidth - menu.width - 8,
        preferred >= 8 && preferred + menu.width <= window.innerWidth - 8 ? preferred : alternate));
      const top = Math.max(8, Math.min(window.innerHeight - menu.height - 8,
        trigger.top + (trigger.height - menu.height) / 2));
      setMenuPosition({ left, top });
    };
    const frame = window.requestAnimationFrame(positionMenu);
    const dismiss = (event) => {
      if (!rowRef.current?.contains(event.target)) setOpen(false);
    };
    const escape = (event) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("keydown", escape);
    window.addEventListener("resize", positionMenu);
    window.addEventListener("scroll", positionMenu, true);
    return () => {
      window.cancelAnimationFrame(frame);
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("keydown", escape);
      window.removeEventListener("resize", positionMenu);
      window.removeEventListener("scroll", positionMenu, true);
    };
  }, [open, own]);
  const copy = async () => {
    try {
      if (!navigator.clipboard?.writeText) throw new Error("Clipboard access is unavailable.");
      await navigator.clipboard.writeText(text);
      setFeedback("Copied");
    } catch {
      setFeedback("Could not copy message");
    }
    if (feedbackRef.current) window.clearTimeout(feedbackRef.current);
    feedbackRef.current = window.setTimeout(() => setFeedback(""), 1800);
  };
  const run = (action) => {
    setOpen(false);
    action?.();
  };
  return (
    <div
      ref={rowRef}
      className={`message-row${own ? " own" : ""}${className ? ` ${className}` : ""}`}
      onTouchStart={(event) => {
        if (event.target.closest(".message-action-wrap")) return;
        clearHold();
        holdRef.current = window.setTimeout(() => setOpen(true), 520);
      }}
      onTouchMove={clearHold}
      onTouchEnd={clearHold}
      onTouchCancel={clearHold}
      onContextMenu={(event) => {
        event.preventDefault();
        setOpen(true);
      }}
    >
      {children}
      <div className={`message-action-wrap${open ? " open" : ""}`}>
        <button ref={triggerRef} type="button" className="message-action-trigger" aria-label="Message actions" title="Message actions" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((current) => !current)}><Icon n="more" s={18} /></button>
        {open && <div ref={menuRef} className="message-action-menu" style={menuPosition ? { left: menuPosition.left, top: menuPosition.top, visibility: "visible" } : { visibility: "hidden" }} role="menu" aria-label="Message actions">
          {onReply && <button type="button" role="menuitem" onClick={() => run(() => onReply())}>Reply</button>}
          <button type="button" role="menuitem" onClick={copy}>Copy text</button>
          {onEdit && <button type="button" role="menuitem" onClick={() => run(() => onEdit())}>Edit message</button>}
          {onDelete && <button type="button" role="menuitem" className="message-action-delete" onClick={() => run(() => onDelete())}>Delete message</button>}
          {feedback && <span className="message-action-feedback" role="status">{feedback}</span>}
        </div>}
      </div>
    </div>
  );
}

export function WorkflowQuoteCard({ reference, quote, onOpen, compact = false }) {
  const kindLabel = reference.kind === "lab" ? "LAB REQUEST" : "PRESCRIPTION";
  const Tag = onOpen ? "button" : "div";
  return <Tag {...(onOpen ? { type: "button", onClick: () => onOpen(reference) } : {})} className={`workflow-chat-quote${compact ? " compact" : ""}`}>
    <span className="workflow-chat-quote-mark"><Icon n={reference.kind === "lab" ? "flask" : "pill"} s={15} /></span>
    <span className="workflow-chat-quote-copy"><small>{kindLabel} · {reference.eventLabel || "Care update"}</small><b>{reference.patient || "Patient"}</b>{quote && <span>{quote}</span>}</span>
    {onOpen && <span className="workflow-chat-quote-open">View update <span aria-hidden="true">→</span></span>}
  </Tag>;
}

export function makeReplySnapshot(message, me, partnerLabel) {
  const parsed = parseWorkflowMessage(message.text);
  const reference = parsed?.reference || parsed?.reply?.reference || null;
  const quote = parsed?.quote || parsed?.reply?.quote || "";
  const messageBody = parsed
    ? parsed.body || (reference ? "" : parsed.reply?.text || parsed.quote)
    : messageText(message.text);
  const text = messageBody || (message.attachments?.length
    ? message.attachments.some((attachment) => String(attachment.contentType || attachment.file?.type || "").startsWith("image/"))
      ? "Image attachment"
      : "File attachment"
    : "");
  return {
    author: message.from === me ? "You" : message.from === "doctor" ? "Doctor" : partnerLabel,
    text,
    reference,
    quote,
  };
}

export function ReplyQuoteCard({ reply, onOpen, compact = false }) {
  return <div className={`chat-reply-embed${compact ? " compact" : ""}`}>
    <span className="chat-reply-embed-label">REPLY · {reply.author}</span>
    {reply.text && <p>{reply.text}</p>}
    {reply.reference && <WorkflowQuoteCard reference={reply.reference} quote={reply.quote} onOpen={onOpen} compact />}
  </div>;
}

export function Chat({ rx, me, dispatch, tall, dispatchType = "chat", partnerLabel = "Partner", workflowContext, setWorkflowContext, onOpenWorkflowEvent }) {
  const [t, setT] = useState(""); const [sending, setSending] = useState(false); const [optimisticMessages, setOptimisticMessages] = useState([]); const [messageOverrides, setMessageOverrides] = useState({}); const [deletedIds, setDeletedIds] = useState(new Set()); const [editingId, setEditingId] = useState(null); const [editingWorkflow, setEditingWorkflow] = useState(null); const [editText, setEditText] = useState(""); const [replyTo, setReplyTo] = useState(null); const [actionError, setActionError] = useState(""); const [chatAttachments, setChatAttachments] = useState([]); const [attachmentError, setAttachmentError] = useState(""); const end = useRef(null); const composer = useRef(null);
  const serverMessages = rx.chat.map((message) => messageOverrides[message.id] ? { ...message, ...messageOverrides[message.id] } : message).filter((message) => !deletedIds.has(message.id));
  const combinedMessages = [...new Map([...serverMessages, ...optimisticMessages].map((message) => [message.id, message])).values()];
  const replyPreview = replyTo ? makeReplySnapshot(replyTo, me, partnerLabel) : null;
  useEffect(() => { end.current?.scrollIntoView({ block: "nearest" }); }, [combinedMessages.length, rx.id]);
  useEffect(() => {
    setOptimisticMessages([]);
    setMessageOverrides({});
    setDeletedIds(new Set());
    setEditingId(null);
    setEditingWorkflow(null);
    setReplyTo(null);
    setActionError("");
    setChatAttachments([]);
    setAttachmentError("");
  }, [rx.id]);
  const addChatAttachments = (files) => {
    const selection = prepareChatAttachments(files, chatAttachments.length);
    setChatAttachments((current) => [...current, ...selection.attachments]);
    setAttachmentError(selection.error);
  };
  const go = async (e) => {
    e.preventDefault();
    const body = t.trim();
    if (!body && !chatAttachments.length) return;
    const reply = replyTo ? makeReplySnapshot(replyTo, me, partnerLabel) : null;
    const text = reply
      ? serializeReplyMessage(reply, body)
      : workflowContext
        ? serializeWorkflowMessage(workflowContext, workflowContext.quote, body)
        : body;
    if ((!text && !chatAttachments.length) || sending) return;
    if (text.length > 4000) {
      setActionError("Shorten the reply before sending.");
      return;
    }
    setSending(true);
    setActionError("");
    if (dispatchType !== "partner-chat") {
      try {
        const result = await dispatch({ type: dispatchType, id: rx.id, msg: { from: me, text, at: now(), attachments: chatAttachments } });
        if (!result) throw new Error("The message could not be sent.");
        setT("");
        setChatAttachments([]);
        setAttachmentError("");
        setReplyTo(null);
        setWorkflowContext?.(null);
      } catch (caught) {
        setActionError(caught.message || "The message could not be sent.");
      } finally {
        setSending(false);
      }
      return;
    }
    const tempId = globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : `optimistic-${Date.now()}`;
    const optimistic = { id: tempId, from: me, text, createdAt: new Date().toISOString(), at: now(), pending: true, attachments: chatAttachments.map((attachment) => ({ ...attachment, contentType: attachment.file.type })) };
    setOptimisticMessages((current) => [...current, optimistic]);
    setT("");
    try {
      const result = await dispatch({ type: dispatchType, id: rx.id, msg: { from: me, text, at: now(), attachments: chatAttachments } });
      if (!result) throw new Error("The message could not be sent.");
      setOptimisticMessages((current) => current.map((message) => message.id === tempId
        ? { ...message, id: typeof result === "string" ? result : tempId, pending: false }
        : message));
      setChatAttachments([]);
      setAttachmentError("");
      setReplyTo(null);
      setWorkflowContext?.(null);
    } catch (caught) {
      setOptimisticMessages((current) => current.filter((message) => message.id !== tempId));
      setActionError(caught.message || "The message could not be sent.");
    } finally {
      setSending(false);
    }
  };
  const saveEdit = async (messageId) => {
    const body = editText.trim();
    if (!body) return;
    setActionError("");
    const text = editingWorkflow
      ? editingWorkflow.reply
        ? serializeReplyMessage(editingWorkflow.reply, body)
        : serializeWorkflowMessage(editingWorkflow.reference, editingWorkflow.quote, body)
      : body;
    const previous = messageOverrides[messageId];
    setMessageOverrides((current) => ({ ...current, [messageId]: { text, editedAt: new Date().toISOString() } }));
    setEditingId(null);
    setEditingWorkflow(null);
    const result = await dispatch({ type: "partner-chat:edit", id: messageId, text });
    if (!result) {
      setMessageOverrides((current) => {
        const next = { ...current };
        if (previous) next[messageId] = previous;
        else delete next[messageId];
        return next;
      });
      setActionError("The message could not be edited.");
    }
  };
  const deleteMessage = async (messageId) => {
    setActionError("");
    setDeletedIds((current) => new Set([...current, messageId]));
    const result = await dispatch({ type: "partner-chat:delete", id: messageId });
    if (!result) {
      setDeletedIds((current) => {
        const next = new Set(current);
        next.delete(messageId);
        return next;
      });
      setActionError("The message could not be deleted.");
    }
  };
  return (
    <div className={"chat" + (tall ? " tall" : "")}>
      <div className="msgs" role="log" aria-live="polite">
        {combinedMessages.length === 0 && <div className="empty-chat"><span className="ibx"><Icon n="chat" /></span><b>Your conversation starts here</b><span className="muted">Send a message to this care team.</span></div>}
        {combinedMessages.map((m, i) => {
          const day = messageDayLabel(m.createdAt);
          const previousDay = i > 0 ? messageDayLabel(combinedMessages[i - 1].createdAt) : null;
          const workflowMessage = parseWorkflowMessage(m.text);
          const visibleBody = workflowMessage ? workflowMessage.body : messageText(m.text);
          const richContent = Boolean(workflowMessage?.reply || workflowMessage?.reference || m.attachments?.length);
          return (
            <Fragment key={m.id || `${m.createdAt || m.at}-${i}`}>
              {day !== previousDay && <div className="date-divider"><span>{day}</span></div>}
              <MessageActionable
                own={m.from === me}
                text={messageText(m.text)}
                onReply={() => { setReplyTo(m); setWorkflowContext?.(null); composer.current?.focus(); }}
                onEdit={dispatchType === "partner-chat" && m.from === me ? () => { setEditingId(m.id); setEditingWorkflow(workflowMessage); setEditText(workflowMessage ? workflowMessage.body : m.text); } : undefined}
                onDelete={dispatchType === "partner-chat" && m.from === me ? () => deleteMessage(m.id) : undefined}
              >
                <div className={`msg${m.from === me ? " me" : ""}${richContent ? " has-rich-content" : ""}`}>
                  {editingId === m.id ? (
                    <div className="message-edit">
                      <input className="in" value={editText} onChange={(event) => setEditText(event.target.value)} aria-label="Edit message" />
                      <div className="message-edit-actions"><button type="button" className="btn sm" disabled={!editText.trim()} onClick={() => saveEdit(m.id)}>Save</button><button type="button" className="btn sm line" onClick={() => { setEditingId(null); setEditingWorkflow(null); }}>Cancel</button></div>
                    </div>
                  ) : <>
                    {workflowMessage?.reply && <ReplyQuoteCard reply={workflowMessage.reply} onOpen={onOpenWorkflowEvent} />}
                    {workflowMessage?.reference && <WorkflowQuoteCard reference={workflowMessage.reference} quote={workflowMessage.quote} onOpen={onOpenWorkflowEvent} />}
                    {visibleBody?.trim() && <span className="msg-body">{visibleBody}</span>}
                  </>}
                  {editingId !== m.id && <MessageMedia attachments={m.attachments || []} />}
                  <small>{m.from === me ? "You" : m.from === "doctor" ? "Doctor" : partnerLabel} · {m.at || "Time unavailable"}{m.editedAt ? " · edited" : ""}</small>
                </div>
              </MessageActionable>
            </Fragment>
          );
        })}
        <div ref={end} />
      </div>
      {actionError && <p className="chat-action-error" role="alert">{actionError}</p>}
      {(workflowContext || replyTo) && <div className="chat-reply-context"><span><b>{workflowContext ? "Replying to this care update" : `Replying to ${replyTo.from === me ? "your message" : partnerLabel}`}</b><button type="button" aria-label="Cancel reply" onClick={() => { setReplyTo(null); setWorkflowContext?.(null); }}>×</button></span>
        {workflowContext && <WorkflowQuoteCard reference={workflowContext} quote={workflowContext.quote} onOpen={onOpenWorkflowEvent} compact />}
        {!workflowContext && replyPreview && <ReplyQuoteCard reply={replyPreview} onOpen={onOpenWorkflowEvent} compact />}
      </div>}
      <form className="chat-compose" onSubmit={go}>
        <ChatPendingAttachments attachments={chatAttachments} onRemove={(id) => setChatAttachments((current) => current.filter((attachment) => attachment.id !== id))} />
        {attachmentError && <p className="chat-attachment-error" role="alert">{attachmentError}</p>}
        <div className="chat-compose-row">
          <ChatAttachmentButton disabled={sending || chatAttachments.length >= MAX_CHAT_ATTACHMENTS} onFiles={addChatAttachments} />
          <input ref={composer} className="in" value={t} maxLength={workflowContext || replyTo ? 3000 : 4000} onChange={(e) => setT(e.target.value)} placeholder="Write a message…" aria-label="Message" disabled={sending} />
          <button type="submit" className="btn send-btn" disabled={(!t.trim() && !chatAttachments.length) || sending} aria-label="Send message"><Icon n="send" s={18} /><span>{sending ? "Sending…" : "Send"}</span></button>
        </div>
      </form>
    </div>
  );
}
export function Messages({ s, dispatch, me, sel, setSel, theme, workflowContext, setWorkflowContext, onOpenWorkflowEvent }) {
  const sourceConversations = s.conversations?.length ? s.conversations : s.rx;
  const cur = sourceConversations.find((r) => r.id === sel);
  const [phoneLayout, setPhoneLayout] = useState(() => typeof window !== "undefined" && window.matchMedia("(max-width: 639px)").matches);
  const [query, setQuery] = useState("");
  const conversations = sourceConversations.filter((r) => `${r.patient} ${r.context || r.items?.map((item) => item.drug).join(" ") || ""}`.toLowerCase().includes(query.toLowerCase()));
  const partner = cur?.partnerName || (me === "doctor" ? ROLES.find((role) => role.key === "pharmacy").name : "Doctor");
  const partnerRoleLabel = cur?.partnerRole === "lab" ? "Laboratory" : cur?.partnerRole === "pharmacy" ? "Pharmacy" : cur?.partnerRole === "support" ? "RoseHeal Support" : "Doctor";
  const chatTheme = me === "lab" || cur?.partnerRole === "lab"
    ? "lab"
    : me === "pharmacy" || cur?.partnerRole === "pharmacy" || cur?.items?.length
      ? "pharmacy"
      : me === "doctor"
        ? "doctor"
        : null;
  useEffect(() => {
    const media = window.matchMedia("(max-width: 639px)");
    const updateLayout = () => setPhoneLayout(media.matches);
    updateLayout();
    media.addEventListener?.("change", updateLayout);
    return () => media.removeEventListener?.("change", updateLayout);
  }, []);
  const selectConversation = (id) => { setWorkflowContext?.(null); setSel(id); };
  const closeConversation = () => { setWorkflowContext?.(null); setSel(null); };
  useEffect(() => {
    if (!cur || !phoneLayout) return undefined;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const closeOnEscape = (event) => {
      if (event.key === "Escape") closeConversation();
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [cur?.id, phoneLayout, setSel]);
  const panel = (
    <section className={`m2${cur ? " open" : ""}`} data-chat-theme={chatTheme || undefined} aria-label="Messages">
      <aside className="tl">
        <label className="thread-search"><Icon n="search" s={18} /><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a patient" aria-label="Find a conversation" /></label>
        <div className="tlh"><div><span className="eyebrow">CARE TEAM</span><b className="serif">Conversations</b></div><span className="thread-count">{sourceConversations.length}</span></div>
        <div className="thread-list">
          {conversations.map((r) => { const last = r.chat[r.chat.length - 1]; return (
            <button key={r.id} className="th" aria-current={r.id === sel} onClick={() => selectConversation(r.id)}>
              <Avatar name={r.patient} />              <span className="thread-copy"><b>{r.patient}</b><small>{last ? messageText(last.text).trim() || (last.attachments?.length ? "Photo or file attached" : "Message") : r.context || "Start a conversation"}</small><span className="thread-drug">{r.context || (r.items?.length ? `${r.items.length} prescribed ${r.items.length === 1 ? "medicine" : "medicines"}` : "Secure conversation")}</span></span><em>{last ? last.at || "Time unavailable" : "No recent activity"}</em>
            </button>); })}
          {conversations.length === 0 && <div className="empty thread-empty">{sourceConversations.length ? "No conversations match that search." : "Conversations start when a care-team account is available."}</div>}
        </div>
      </aside>
      <section className="cv" aria-label={cur ? `Conversation with ${cur.patient}` : "Conversation"}>
        {cur ? (<>
          <div className="cvh"><button className="ic back" onClick={closeConversation} aria-label="Back to conversations"><Icon n="back" /></button><Avatar name={cur.partnerName || cur.patient} /><div className="contact-heading"><b>{cur.partnerName || cur.patient}</b><div className="muted">Care team · {partnerRoleLabel}</div></div>{cur.status && <span className={"st" + (cur.status === "dispensed" ? " ok" : cur.status === "substitute" ? " warn" : "")}>{RX_STATUS[cur.status]}</span>}</div>
          {cur.items?.length > 0 && <div className="rx-context"><span className="context-icon"><Icon n="pill" s={18} /></span><div className="context-copy"><span className="eyebrow">PRESCRIPTION CONTEXT</span><b>{cur.items.map((item) => item.drug).join(", ")}</b><span className="muted">{cur.items.map((item) => item.how).join(" · ")}</span></div><span className="context-link">{cur.interim ? "Interim" : "Care plan"}</span></div>}
          <Chat rx={cur} me={me} dispatch={dispatch} dispatchType={cur.dispatchType || "chat"} partnerLabel={cur.partnerName || partner} workflowContext={workflowContext} setWorkflowContext={setWorkflowContext} onOpenWorkflowEvent={onOpenWorkflowEvent} />
        </>) : (<div className="blank"><span className="ibx"><Icon n="chat" s={26} /></span><b>Choose a conversation</b><span className="muted">Patient and prescription updates will appear here.</span></div>)}
      </section>
    </section>
  );
  return cur && phoneLayout
    ? createPortal(<div className={`workspace-chat-portal cl app-${me}`} data-theme={theme}>{panel}</div>, document.body)
    : panel;
}
export const Tasks = ({ list }) => list.length === 0 ? null : (
  <section className="task-section" aria-label="Needs your attention">
    <div className="section-heading"><div><span className="eyebrow">PRIORITY QUEUE</span><h2 className="serif">Needs your attention</h2></div><span className="thread-count">{list.length}</span></div>
    <div className="task-list">{list.map((t) => (<article key={t.k} className={`tk tk-${t.kind || "document"}`}><span className="task-icon"><Icon n={t.kind === "rx" ? "pill" : t.kind === "lab" ? "flask" : "doc"} s={19} /></span><div><b>{t.t}</b><span className="muted">{t.d}</span></div><button className="btn sm" onClick={t.f}>{t.a}<span aria-hidden="true">→</span></button></article>))}</div>
  </section>
);
export const Metrics = ({ items }) => (
  <section className="stats" aria-label="Workspace summary">
    {items.map((item) => (<div key={item.label} className="metric home-metric-card"><MetricArtwork /><span className="metric-icon"><Icon n={item.icon} s={18} /></span><div className="metric-copy"><b>{item.value}</b><span>{item.label}</span>{item.detail && <small>{item.detail}</small>}</div></div>))}
  </section>
);
export function MetricArtwork() {
  return <svg className="home-metric-art" viewBox="0 0 200 180" preserveAspectRatio="xMaxYMin slice" aria-hidden="true">
    {[14, 31, 48, 65, 82, 99, 116].map((radius) => <circle key={radius} cx="160" cy="36" r={radius} />)}
  </svg>;
}
export const DonutChart = ({ items, label = "Total", size = 132 }) => {
  const total = items.reduce((sum, item) => sum + Math.max(0, Number(item.value) || 0), 0);
  const radius = 48;
  const circumference = 2 * Math.PI * radius;
  let offset = 0;
  const description = items.map((item) => `${item.label}: ${Math.max(0, Number(item.value) || 0)}`).join(", ");
  return (
    <div className="chart-donut" role="img" aria-label={`${label}: ${total}. ${description}`}>
      <svg width={size} height={size} viewBox="0 0 120 120" aria-hidden="true">
        <circle cx="60" cy="60" r={radius} fill="none" stroke="var(--line)" strokeWidth="12" />
        {items.map((item) => {
          const value = Math.max(0, Number(item.value) || 0);
          const length = total ? circumference * value / total : 0;
          const dashOffset = -offset;
          offset += length;
          const visibleLength = Math.max(0, length - 3);
          return <circle key={item.label} cx="60" cy="60" r={radius} fill="none" stroke={item.color} strokeWidth="12" strokeLinecap="round" strokeDasharray={`${visibleLength} ${circumference - visibleLength}`} strokeDashoffset={dashOffset} transform="rotate(-90 60 60)" />;
        })}
      </svg>
      <div className="chart-donut-center"><b>{total}</b><span>{label}</span></div>
    </div>
  );
};
export const MiniBarChart = ({ items, label = "Activity", compact = false }) => {
  const max = Math.max(1, ...items.map((item) => Number(item.value) || 0));
  return (
    <div className={`chart-bars${compact ? " compact" : ""}`} role="img" aria-label={label}>
      {items.map((item) => (
        <div key={item.label} className="chart-bar-column">
          <span className="chart-bar-value">{item.value}</span>
          <div className="chart-bar-track"><i style={{ height: `${Math.max(8, (Number(item.value) || 0) / max * 100)}%`, background: item.color || "var(--v)" }} /></div>
          <small>{item.label}</small>
        </div>
      ))}
    </div>
  );
};
export const DashboardHero = ({ icon, children, caption }) => (
  <section className="hero2">
    <div className="hero-copy"><span className="pill"><span className="live-dot" />Today at a glance</span><h2 className="serif big">{children}</h2>{caption && <p>{caption}</p>}</div>
    <div className="hero-art" aria-hidden="true"><span className="hero-orbit orbit-one" /><span className="hero-orbit orbit-two" /><span className="hero-symbol"><Icon n={icon} s={30} /></span><span className="hero-art-label">ROSEHEAL <i>·</i> CONNECTED CARE</span></div>
  </section>
);
export const sentence = (n, one, many, none) => (n === 0 ? none : `${n} ${n === 1 ? one : many}`);
