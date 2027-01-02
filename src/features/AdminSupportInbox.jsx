import { useCallback, useEffect, useRef, useState } from "react";
import { Icon, makeReplySnapshot, MessageActionable, ReplyQuoteCard, WorkflowQuoteCard } from "../components/ui.jsx";
import { parseWorkflowMessage, serializeReplyMessage, workflowMessagePreview } from "../data/workflowMessages.js";
import { ChatAttachmentButton, ChatPendingAttachments, MAX_CHAT_ATTACHMENTS, MessageMedia, prepareChatAttachments } from "../components/MessageMedia.jsx";
import { mapAttachments, throwAfterChatCleanup, uploadChatAttachments } from "../data/workspace.js";

function roleLabel(role) {
  if (role === "doctor") return "Doctor";
  if (role === "lab") return "Laboratory";
  if (role === "pharmacy") return "Pharmacy";
  return "Partner";
}

function formatThreadTime(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const today = new Date();
  return date.toDateString() === today.toDateString()
    ? date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
    : date.toLocaleDateString([], { month: "short", day: "numeric" });
}

function formatMessageTime(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? ""
    : date.toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
}

function getInboxError(error, fallback) {
  const details = [error?.message, error?.details, error?.hint].filter(Boolean).join(" ");
  if (error?.code === "PGRST202" && /admin_(list_support_conversations|list_support_messages|mark_support_read|send_support_message)/.test(details)) {
    return "The support inbox migration is not applied or the Supabase API schema cache is stale.";
  }
  return error?.message || fallback;
}

export default function AdminSupportInbox({ client, user, initialFilter = "" }) {
  const [threads, setThreads] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [filter, setFilter] = useState("");
  const [draft, setDraft] = useState("");
  const [replyTo, setReplyTo] = useState(null);
  const [messageAttachments, setMessageAttachments] = useState([]);
  const [attachmentError, setAttachmentError] = useState("");
  const [threadsLoading, setThreadsLoading] = useState(true);
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [threadsError, setThreadsError] = useState("");
  const [conversationError, setConversationError] = useState("");
  const [realtimeError, setRealtimeError] = useState("");
  const selectedIdRef = useRef(null);
  const replyInputRef = useRef(null);
  const messageEndRef = useRef(null);

  const loadThreads = useCallback(async (silent = false) => {
    if (!silent) setThreadsLoading(true);
    try {
      const { data, error } = await client.rpc("admin_list_support_conversations", { p_limit: 100 });
      if (error) throw error;
      const nextThreads = data || [];
      setThreads(nextThreads);
      setThreadsError("");

      const selectedStillExists = nextThreads.some((thread) => thread.conversation_id === selectedIdRef.current);
      if (!selectedStillExists && selectedIdRef.current) {
        selectedIdRef.current = null;
        setSelectedId(null);
      }
    } catch (caught) {
      setThreadsError(getInboxError(caught, "Could not load support conversations."));
    } finally {
      if (!silent) setThreadsLoading(false);
    }
  }, [client]);

  const loadConversation = useCallback(async (conversationId, silent = false) => {
    if (!conversationId) return;
    if (!silent) setMessagesLoading(true);
    try {
      const { data, error } = await client.rpc("admin_list_support_messages", {
        p_conversation_id: conversationId,
        p_limit: 100,
      });
      if (error) throw error;
      if (selectedIdRef.current !== conversationId) return;

      const rawMessages = data || [];
      const signedAttachments = await mapAttachments(
        client,
        rawMessages.flatMap((message) => message.attachments || []),
        "chat-files",
      );
      const attachmentById = new Map(signedAttachments.map((attachment) => [attachment.id, attachment]));
      const nextMessages = rawMessages.map((message) => ({
        ...message,
        attachments: (message.attachments || []).map((attachment) => attachmentById.get(attachment.id)),
      }));
      setMessages(nextMessages);
      const lastMessage = nextMessages[nextMessages.length - 1];
      if (lastMessage) {
        const { error: readError } = await client.rpc("admin_mark_support_read", {
          p_conversation_id: conversationId,
          p_read_through: lastMessage.created_at,
        });
        if (readError) throw readError;
      }
      setConversationError("");
      await loadThreads(true);
    } catch (caught) {
      if (selectedIdRef.current === conversationId) {
        setConversationError(getInboxError(caught, "Could not load this support conversation."));
      }
    } finally {
      if (!silent && selectedIdRef.current === conversationId) setMessagesLoading(false);
    }
  }, [client, loadThreads]);

  useEffect(() => {
    void loadThreads();
  }, [loadThreads]);

  useEffect(() => {
    setFilter(initialFilter);
  }, [initialFilter]);

  useEffect(() => {
    const target = initialFilter.trim().toLowerCase();
    if (!target || selectedIdRef.current) return;
    const matches = threads.filter((thread) => [
      thread.owner_name,
      thread.owner_email,
    ].some((value) => String(value || "").trim().toLowerCase() === target));
    if (matches.length === 1) {
      selectedIdRef.current = matches[0].conversation_id;
      setSelectedId(matches[0].conversation_id);
    }
  }, [initialFilter, threads]);

  useEffect(() => {
    if (!selectedId) {
      setMessages([]);
      setConversationError("");
      setMessageAttachments([]);
      setAttachmentError("");
      return;
    }
    setDraft("");
    setReplyTo(null);
    setMessageAttachments([]);
    setAttachmentError("");
    void loadConversation(selectedId);
  }, [loadConversation, selectedId]);

  useEffect(() => {
    if (!selectedId) return undefined;
    const previousOverflow = document.body.style.overflow;
    const phoneLayout = window.matchMedia("(max-width: 639px)");
    const updateOverflow = () => {
      document.body.style.overflow = phoneLayout.matches ? "hidden" : previousOverflow;
    };
    updateOverflow();
    const closeOnEscape = (event) => {
      if (event.key === "Escape" && phoneLayout.matches) {
        selectedIdRef.current = null;
        setSelectedId(null);
      }
    };
    phoneLayout.addEventListener?.("change", updateOverflow);
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      document.body.style.overflow = previousOverflow;
      phoneLayout.removeEventListener?.("change", updateOverflow);
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [selectedId]);

  useEffect(() => {
    const refresh = () => {
      void loadThreads(true);
      if (selectedId) void loadConversation(selectedId, true);
    };
    const channel = client.channel("admin-support-inbox")
      .on("postgres_changes", { event: "*", schema: "public", table: "partner_messages" }, refresh)
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "partner_conversations" }, refresh)
      .subscribe((status) => {
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          setRealtimeError("Live updates are unavailable. The inbox will refresh automatically.");
        } else if (status === "SUBSCRIBED") {
          setRealtimeError("");
        }
      });
    const timer = window.setInterval(refresh, 30000);
    return () => {
      window.clearInterval(timer);
      client.removeChannel(channel);
    };
  }, [client, loadConversation, loadThreads, selectedId]);

  useEffect(() => {
    messageEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages]);

  const selectedThread = threads.find((thread) => thread.conversation_id === selectedId);
  const normalizedFilter = filter.trim().toLowerCase();
  const visibleThreads = threads.filter((thread) => [
    thread.owner_name,
    thread.owner_email,
    thread.partner_role,
    thread.organization_name,
  ].some((value) => String(value || "").toLowerCase().includes(normalizedFilter)));
  const unreadTotal = threads.reduce((total, thread) => total + Number(thread.unread_count || 0), 0);

  const selectThread = (conversationId) => {
    selectedIdRef.current = conversationId;
    setSelectedId(conversationId);
  };

  const addMessageAttachments = (files) => {
    const selection = prepareChatAttachments(files, messageAttachments.length);
    setMessageAttachments((current) => [...current, ...selection.attachments]);
    setAttachmentError(selection.error);
  };

  const sendReply = async (event) => {
    event.preventDefault();
    if (!selectedId || (!draft.trim() && !messageAttachments.length) || sending) return;
    const body = replyTo ? serializeReplyMessage(replyTo, draft.trim()) : draft.trim();
    if (body.length > 4000) {
      setConversationError("Shorten the reply before sending.");
      return;
    }
    setSending(true);
    setConversationError("");
    let uploadedPaths = [];
    try {
      const uploaded = await uploadChatAttachments(client, messageAttachments, {
        targetId: selectedId,
        targetType: "partner",
        userId: user.id,
      });
      uploadedPaths = uploaded.uploadedPaths;
      let result;
      try {
        result = await client.rpc("admin_send_support_message", {
          p_conversation_id: selectedId,
          p_body: body,
          p_attachments: uploaded.metadata,
        });
      } catch (error) {
        await throwAfterChatCleanup(client, uploadedPaths, error);
      }
      if (!result) {
        await throwAfterChatCleanup(client, uploadedPaths, new Error("Message could not be sent."));
      }
      const { error } = result;
      if (error) await throwAfterChatCleanup(client, uploadedPaths, error);
      setDraft("");
      setReplyTo(null);
      setMessageAttachments([]);
      setAttachmentError("");
      await Promise.all([loadConversation(selectedId, true), loadThreads(true)]);
    } catch (caught) {
      setConversationError(getInboxError(caught, "Could not send this reply."));
    } finally {
      setSending(false);
    }
  };

  return (
    <section className="admin-support">
      <header className="admin-support-heading">
        <div>
          <span className="admin-eyebrow">PARTNER CARE</span>
          <h2>Support inbox</h2>
          <p>One shared queue for doctor, laboratory, and pharmacy messages.</p>
        </div>
        <div className="admin-support-summary">
          <span>{threads.length} conversations</span>
          <span>{unreadTotal} unread</span>
          <button type="button" className="btn line sm" onClick={() => void loadThreads()} disabled={threadsLoading}>
            {threadsLoading ? "Refreshing…" : "Refresh"}
          </button>
        </div>
      </header>

      {(threadsError || realtimeError) && <p className="admin-alert" role="alert">{threadsError || realtimeError}</p>}

      <div className={`admin-support-inbox${selectedId ? " has-selection" : ""}`}>
        <aside className="admin-support-threads" aria-label="Support conversations">
          <label className="admin-support-search">
            <Icon n="search" s={17} />
            <span className="sr-only">Search support conversations</span>
            <input value={filter} onChange={(event) => setFilter(event.target.value)} placeholder="Search people or workspace" />
          </label>
          <div className="admin-support-thread-list">
            {threadsLoading && !threads.length
              ? <p className="admin-support-empty">Loading conversations…</p>
              : visibleThreads.map((thread) => (
                <button
                  type="button"
                  key={thread.conversation_id}
                  className={`admin-support-thread${selectedId === thread.conversation_id ? " active" : ""}`}
                  aria-current={selectedId === thread.conversation_id ? "true" : undefined}
                  onClick={() => selectThread(thread.conversation_id)}
                >
                  <span className={`admin-support-avatar role-${thread.partner_role || "partner"}`}>
                    {(thread.owner_name || thread.owner_email || "?").slice(0, 1).toUpperCase()}
                  </span>
                  <span className="admin-support-thread-copy">
                    <span className="admin-support-thread-title">
                      <b>{thread.owner_name || "Partner"}</b>
                      <time>{formatThreadTime(thread.latest_message_at)}</time>
                    </span>
                    <span className="admin-support-thread-meta">
                      {roleLabel(thread.partner_role)}{thread.organization_name ? ` · ${thread.organization_name}` : ""}
                    </span>
                    <span className="admin-support-thread-preview">{thread.latest_message ? workflowMessagePreview(thread.latest_message) : "No messages yet"}</span>
                  </span>
                  {Number(thread.unread_count) > 0 && <span className="admin-support-unread">{thread.unread_count}</span>}
                </button>
              ))}
            {!threadsLoading && !visibleThreads.length && (
              <p className="admin-support-empty">
                {threads.length ? "No conversations match your search." : "Support conversations will appear here."}
              </p>
            )}
          </div>
        </aside>

        <section className="admin-support-conversation" data-partner-role={selectedThread?.partner_role || undefined} aria-label="Selected support conversation">
          {selectedThread ? <>
            <header className="admin-support-conversation-heading">
              <button
                type="button"
                className="admin-support-back"
                aria-label="Back to support conversations"
                onClick={() => selectThread(null)}
              >
                <Icon n="back" s={18} />
              </button>
              <span className={`admin-support-avatar role-${selectedThread.partner_role || "partner"}`}>
                {(selectedThread.owner_name || selectedThread.owner_email || "?").slice(0, 1).toUpperCase()}
              </span>
              <span>
                <b>{selectedThread.owner_name || "Partner"}</b>
                <small>{selectedThread.owner_email} · {roleLabel(selectedThread.partner_role)}{selectedThread.organization_name ? ` · ${selectedThread.organization_name}` : ""}</small>
              </span>
            </header>

            {conversationError && <p className="admin-alert admin-support-error" role="alert">{conversationError}</p>}

            <div className="admin-support-messages" role="log" aria-live="polite" aria-label="Conversation messages">
              {messagesLoading && !messages.length
                ? <p className="admin-support-empty">Loading messages…</p>
                : messages.map((message) => {
                  const parsed = parseWorkflowMessage(message.body);
                  const messageRole = message.is_admin
                    ? message.sender_id === user?.id ? "admin" : "support"
                    : selectedThread.partner_role || "partner";
                  const senderLabel = message.is_admin
                    ? `RoseHeal Support · ${message.sender_name || "Support"}`
                    : `${roleLabel(selectedThread.partner_role)} · ${message.sender_name || "Partner"}`;
                  const visibleBody = parsed ? parsed.body : message.body;
                  const richContent = Boolean(parsed?.reply || parsed?.reference || message.attachments?.length);
                  return (
                    <MessageActionable
                      key={message.message_id}
                      own={message.is_admin}
                      text={workflowMessagePreview(message.body)}
                      className="admin-support-message-row"
                      onReply={() => {
                        setReplyTo(makeReplySnapshot({ from: messageRole, text: message.body, attachments: message.attachments }, "admin", senderLabel));
                        replyInputRef.current?.focus();
                      }}
                    >
                      <article className={`admin-support-message${message.is_admin ? " from-admin" : ""}${richContent ? " has-rich-content" : ""}`}>
                        <span className="admin-support-message-sender">
                          {message.is_admin
                            ? message.sender_id === user?.id ? "You" : senderLabel
                            : senderLabel}
                        </span>
                        {parsed?.reply && <ReplyQuoteCard reply={parsed.reply} />}
                        {parsed?.reference && <WorkflowQuoteCard reference={parsed.reference} quote={parsed.quote} />}
                        {visibleBody?.trim() && <p>{visibleBody}</p>}
                        <MessageMedia attachments={message.attachments || []} />
                        <time>{formatMessageTime(message.created_at)}</time>
                      </article>
                    </MessageActionable>
                  );
                })}
              {!messagesLoading && !messages.length && <p className="admin-support-empty">Start the conversation with a reply.</p>}
              <div ref={messageEndRef} />
            </div>

            {replyTo && <div className="admin-support-reply-context">
              <span><b>Replying to {replyTo.author}</b><button type="button" aria-label="Cancel reply" onClick={() => setReplyTo(null)}>×</button></span>
              <ReplyQuoteCard reply={replyTo} compact />
            </div>}
            <form className="admin-support-reply" onSubmit={sendReply}>
              <ChatPendingAttachments attachments={messageAttachments} onRemove={(id) => setMessageAttachments((current) => current.filter((attachment) => attachment.id !== id))} />
              {attachmentError && <p className="chat-attachment-error" role="alert">{attachmentError}</p>}
              <label className="sr-only" htmlFor="admin-support-reply">Write a reply</label>
              <textarea
                ref={replyInputRef}
                id="admin-support-reply"
                value={draft}
                maxLength={replyTo ? 3000 : 4000}
                onChange={(event) => setDraft(event.target.value)}
                placeholder="Write a reply…"
                rows={2}
                disabled={sending}
              />
              <div className="admin-support-reply-footer">
                <ChatAttachmentButton disabled={sending || messageAttachments.length >= MAX_CHAT_ATTACHMENTS} onFiles={addMessageAttachments} />
                <small>Replies are sent to the partner’s workspace and notification inbox.</small>
                <button className="btn" type="submit" disabled={sending || (!draft.trim() && !messageAttachments.length)}>
                  <Icon n="send" s={16} />{sending ? "Sending…" : "Send reply"}
                </button>
              </div>
            </form>
          </> : (
            <div className="admin-support-no-selection">
              <Icon n="chat" s={28} />
              <b>Select a conversation</b>
              <span>Partner support messages will appear in the shared queue.</span>
            </div>
          )}
        </section>
      </div>
    </section>
  );
}
