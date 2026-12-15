import { useEffect, useState } from "react";
import { Icon } from "./ui.jsx";

const MAX_FILE_SIZE = 10 * 1024 * 1024;
const MAX_ATTACHMENTS = 8;

const makeId = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`;
const fileSize = (size) => size < 1024 * 1024 ? `${Math.max(1, Math.round(size / 1024))} KB` : `${(size / (1024 * 1024)).toFixed(1)} MB`;

function AttachmentItem({ attachment }) {
  const [href, setHref] = useState("");
  const file = attachment.file;

  useEffect(() => {
    if (!file) return undefined;
    const url = URL.createObjectURL(file);
    setHref(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  if (file && !href) return null;
  const isImage = file?.type.startsWith("image/");
  const url = file ? href : attachment.url;
  return (
    <a className="attachment-item" href={url} target="_blank" rel="noopener noreferrer" aria-label={`Open ${attachment.name}`}>
      {isImage ? <img className="attachment-thumb" src={url} alt="" loading="lazy" /> : <span className="attachment-icon"><Icon n={file?.type === "application/pdf" ? "doc" : "box"} s={18} /></span>}
      <span className="attachment-copy"><b>{attachment.name}</b><small>{file ? fileSize(file.size) : `Shared link · ${new URL(url).hostname}`}</small></span>
      <span className="attachment-open" aria-hidden="true">↗</span>
    </a>
  );
}

export function AttachmentList({ attachments = [] }) {
  if (!attachments.length) return null;
  return (
    <section className="attachments" aria-label="Attachments">
      <span className="eyebrow">SHARED FILES</span>
      <div className="attachment-list">{attachments.map((attachment) => <AttachmentItem key={attachment.id} attachment={attachment} />)}</div>
    </section>
  );
}

export function AttachmentPicker({ attachments, onChange, heading = "Attach to this request", allowLinks = true }) {
  const [link, setLink] = useState("");
  const [error, setError] = useState("");
  const remaining = MAX_ATTACHMENTS - attachments.length;

  const addFiles = (event) => {
    const files = Array.from(event.currentTarget.files || []);
    event.currentTarget.value = "";
    setError("");
    const additions = [];
    for (const file of files) {
      const isImage = ["image/jpeg", "image/png", "image/webp"].includes(file.type);
      const isPdf = file.type === "application/pdf" || (!file.type && /\.pdf$/i.test(file.name));
      if (!isImage && !isPdf) {
        setError(`${file.name}: choose an image or PDF.`);
      } else if (file.size > MAX_FILE_SIZE) {
        setError(`${file.name}: files must be 10 MB or smaller.`);
      } else {
        additions.push({ id: makeId(), name: file.name, file });
      }
    }
    if (additions.length > remaining) setError(`You can attach up to ${MAX_ATTACHMENTS} items.`);
    onChange([...attachments, ...additions.slice(0, remaining)]);
  };

  const addLink = (event) => {
    event.preventDefault();
    setError("");
    const raw = link.trim();
    const candidate = /^[a-z][a-z\d+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`;
    try {
      const parsed = new URL(candidate);
      if (parsed.protocol !== "https:" || parsed.username || parsed.password || !parsed.hostname.includes(".")) throw new Error("invalid link");
      if (!remaining) throw new Error("limit");
      onChange([...attachments, { id: makeId(), name: parsed.hostname, url: parsed.href }]);
      setLink("");
    } catch {
      setError(!remaining ? `You can attach up to ${MAX_ATTACHMENTS} items.` : "Enter a valid HTTPS share link.");
    }
  };

  const remove = (id) => {
    setError("");
    onChange(attachments.filter((attachment) => attachment.id !== id));
  };

  return (
    <section className="attachment-picker" aria-label="Add attachments">
      <div className="attachment-picker-heading"><b>{heading}</b><span>{attachments.length}/{MAX_ATTACHMENTS}</span></div>
      <div className="attachment-controls">
        <label className="btn sm line attachment-control">Take photo<input className="attachment-input" type="file" accept="image/jpeg,image/png,image/webp" capture="environment" aria-label="Take a photo" onChange={addFiles} disabled={!remaining} /></label>
        <label className="btn sm line attachment-control">Choose files<input className="attachment-input" type="file" accept="image/jpeg,image/png,image/webp,.pdf,application/pdf" multiple aria-label="Choose images or PDFs" onChange={addFiles} disabled={!remaining} /></label>
      </div>
      {allowLinks && <form className="attachment-link-form" onKeyDown={(event) => event.stopPropagation()} onSubmit={addLink}>
        <input className="in" type="url" aria-label="Cloud share link" placeholder="Paste Google Drive, Dropbox, or OneDrive link" value={link} onChange={(event) => setLink(event.target.value)} />
        <button type="submit" className="btn sm line" disabled={!link.trim() || !remaining}>Add link</button>
      </form>}
      <p className="note">{allowLinks
        ? "Images and PDFs are stored in RoseHeal’s private file storage. Cloud links stay with their provider; recipients need access."
        : "Photos and documents are stored in RoseHeal’s private file storage and shared only with the authorized care team."}</p>
      {error && <p className="attachment-error" role="alert">{error}</p>}
      <div className="attachment-list">{attachments.map((attachment) => (
        <div className="attachment-row" key={attachment.id}>
          <AttachmentItem attachment={attachment} />
          <button type="button" className="attachment-remove" aria-label={`Remove ${attachment.name}`} onClick={() => remove(attachment.id)}>Remove</button>
        </div>
      ))}</div>
    </section>
  );
}

const STAGE_LABELS = {
  encounter_opened: "Encounter opened",
  case_update: "Care update",
  lab_sent: "Lab request sent",
  lab_verified: "Lab request verified",
  lab_processing: "Lab processing",
  lab_ready: "Lab results returned",
  prescription_sent: "Prescription sent",
  prescription_accepted: "Prescription accepted",
  prescription_substitute: "Alternative proposed",
  prescription_dispensed: "Prescription dispensed",
};
const ACTOR_LABELS = { doctor: "Doctor", lab: "Laboratory", pharmacy: "Pharmacy" };

function CareUpdateForm({ caseId, prescriptionId, checkpointId, dispatch, onSaved }) {
  const [note, setNote] = useState("");
  const [attachments, setAttachments] = useState([]);
  const [saving, setSaving] = useState(false);

  const submit = async (event) => {
    event.preventDefault();
    if (saving || !note.trim()) return;
    setSaving(true);
    try {
      if (await dispatch({
        type: "timeline+",
        entry: { caseId, prescriptionId, checkpointId, note: note.trim(), attachments },
      })) {
        setNote("");
        setAttachments([]);
        onSaved();
      }
    } finally {
      setSaving(false);
    }
  };

  return <form className="care-update-form" onSubmit={submit}>
    <label className="field">
      <span className="lbl">Progress note</span>
      <textarea className="in" value={note} maxLength={2000} required onChange={(event) => setNote(event.target.value)} placeholder="Describe the update and any context the care team needs." />
    </label>
    <AttachmentPicker
      attachments={attachments}
      onChange={setAttachments}
      heading="Add a photo or document"
      allowLinks={false}
    />
    <button className="btn sm" type="submit" disabled={!note.trim() || saving}>{saving ? "Saving update…" : "Add to timeline"}</button>
  </form>;
}

export function CareTimeline({ entries = [], caseId, prescriptionId = null, dispatch, title = "Care timeline", focusEntryId = null }) {
  const [activeCheckpoint, setActiveCheckpoint] = useState(null);
  const [showNewUpdate, setShowNewUpdate] = useState(false);
  const sortedEntries = [...entries].sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));

  useEffect(() => {
    if (focusEntryId) document.getElementById(`care-event-${focusEntryId}`)?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [focusEntryId, entries]);

  return <section className="care-timeline">
    <div className="care-timeline-heading">
      <div><span className="eyebrow">CHRONOLOGICAL RECORD</span><h3 className="serif">{title}</h3></div>
      {dispatch && <button className="btn sm line" type="button" onClick={() => setShowNewUpdate((open) => !open)}>{showNewUpdate ? "Cancel" : "Add update"}</button>}
    </div>
    {showNewUpdate && dispatch && <CareUpdateForm
      caseId={caseId}
      prescriptionId={prescriptionId}
      dispatch={dispatch}
      onSaved={() => setShowNewUpdate(false)}
    />}
    {!sortedEntries.length && <p className="note">Workflow updates and evidence will appear here as care progresses.</p>}
    <ol className="care-timeline-list">
      {sortedEntries.map((entry) => <li className="care-timeline-event" id={`care-event-${entry.id}`} key={entry.id}>
        <details open={entry.id === focusEntryId || undefined}>
          <summary>
            <span className="care-timeline-marker" aria-hidden="true" />
            <span className="care-timeline-event-copy">
              <b>{STAGE_LABELS[entry.stage] || "Care update"}</b>
              <small>{ACTOR_LABELS[entry.actorRole] || "Care team"} · {new Date(entry.createdAt).toLocaleString()}</small>
            </span>
            <span className="care-timeline-chevron" aria-hidden="true">⌄</span>
          </summary>
          <div className="care-timeline-event-body">
            <p>{entry.note}</p>
            <AttachmentList attachments={entry.attachments} />
            {dispatch && <button className="lnk" type="button" onClick={() => setActiveCheckpoint((current) => current === entry.id ? null : entry.id)}>
              {activeCheckpoint === entry.id ? "Cancel checkpoint update" : "Add note or evidence to this checkpoint"}
            </button>}
            {activeCheckpoint === entry.id && dispatch && <CareUpdateForm
              caseId={caseId}
              prescriptionId={prescriptionId}
              checkpointId={entry.id}
              dispatch={dispatch}
              onSaved={() => setActiveCheckpoint(null)}
            />}
          </div>
        </details>
      </li>)}
    </ol>
  </section>;
}
