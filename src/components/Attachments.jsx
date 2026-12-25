import { useEffect, useState } from "react";
import { Icon } from "./ui.jsx";
import { ImageLightbox } from "./MessageMedia.jsx";

const MAX_FILE_SIZE = 10 * 1024 * 1024;
const MAX_ATTACHMENTS = 8;

const makeId = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`;
const fileSize = (size) => size < 1024 * 1024 ? `${Math.max(1, Math.round(size / 1024))} KB` : `${(size / (1024 * 1024)).toFixed(1)} MB`;

function AttachmentItem({ attachment }) {
  const [href, setHref] = useState("");
  const [imageFailed, setImageFailed] = useState(false);
  const [viewOpen, setViewOpen] = useState(false);
  const file = attachment.file;

  useEffect(() => {
    if (!file) return undefined;
    const url = URL.createObjectURL(file);
    setHref(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const url = file ? href : attachment.url;
  useEffect(() => setImageFailed(false), [url]);
  if (file && !href) return null;
  const isImage = String(file?.type || attachment.contentType || "").startsWith("image/");
  if (!url) return (
    <div className="attachment-item" aria-label={`${attachment.name} unavailable`}>
      <span className="attachment-icon"><Icon n="doc" s={18} /></span>
      <span className="attachment-copy"><b>{attachment.name}</b><small>{attachment.unavailable ? "File unavailable; reload workspace to retry." : "File link unavailable."}</small></span>
    </div>
  );
  if (isImage && !imageFailed) return <>
    <button type="button" className="attachment-item attachment-image-card" onClick={() => setViewOpen(true)} aria-label={`View full image: ${attachment.name}`}>
      <img className="attachment-thumb" src={url} alt={attachment.name} loading="lazy" onError={() => setImageFailed(true)} />
      <span className="attachment-copy"><b>{attachment.name}</b><small>{file ? fileSize(file.size) : `Shared image · ${new URL(url).hostname}`}</small></span>
      <span className="attachment-open" aria-hidden="true">↗</span>
    </button>
    {viewOpen && <ImageLightbox src={url} name={attachment.name} onClose={() => setViewOpen(false)} />}
  </>;
  return (
    <a className="attachment-item" href={url} target="_blank" rel="noopener noreferrer" aria-label={`Open ${attachment.name}`}>
      <span className="attachment-icon"><Icon n={file?.type === "application/pdf" || attachment.contentType === "application/pdf" ? "doc" : "box"} s={18} /></span>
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

export function AttachmentPicker({
  attachments,
  onChange,
  title = "Attach to this request",
  hint = "Images and PDFs are stored in RoseHeal’s private file storage. Cloud links stay with their provider; recipients need access.",
}) {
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
      <div className="attachment-picker-heading"><b>{title}</b><span>{attachments.length}/{MAX_ATTACHMENTS}</span></div>
      <div className="attachment-controls">
        <label className="btn sm line attachment-control">Take photo<input className="attachment-input" type="file" accept="image/jpeg,image/png,image/webp" capture="environment" aria-label="Take a photo" onChange={addFiles} disabled={!remaining} /></label>
        <label className="btn sm line attachment-control">Choose files<input className="attachment-input" type="file" accept="image/jpeg,image/png,image/webp,.pdf,application/pdf" multiple aria-label="Choose images or PDFs" onChange={addFiles} disabled={!remaining} /></label>
      </div>
      <form className="attachment-link-form" onKeyDown={(event) => event.stopPropagation()} onSubmit={addLink}>
        <input className="in" type="url" aria-label="Cloud share link" placeholder="Paste Google Drive, Dropbox, or OneDrive link" value={link} onChange={(event) => setLink(event.target.value)} />
        <button type="submit" className="btn sm line" disabled={!link.trim() || !remaining}>Add link</button>
      </form>
      <p className="note">{hint}</p>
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
