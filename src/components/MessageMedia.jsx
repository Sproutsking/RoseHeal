import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { isImageAttachment } from "../lib/attachmentMedia.js";

const clampZoom = (value) => Math.min(5, Math.max(1, value));
const distance = (first, second) => Math.hypot(first.x - second.x, first.y - second.y);
export const MAX_CHAT_ATTACHMENTS = 8;
const fileSize = (size = 0) => size < 1024 * 1024
  ? `${Math.max(1, Math.round(size / 1024))} KB`
  : `${(size / (1024 * 1024)).toFixed(1)} MB`;

export function prepareChatAttachments(files, currentCount) {
  const remaining = MAX_CHAT_ATTACHMENTS - currentCount;
  const attachments = [];
  let error = "";
  for (const file of files) {
    const isImage = ["image/jpeg", "image/png", "image/webp"].includes(file.type);
    const isPdf = file.type === "application/pdf" || (!file.type && /\.pdf$/i.test(file.name));
    if (!isImage && !isPdf) error = `${file.name}: choose an image or PDF.`;
    else if (file.size > 10 * 1024 * 1024) error = `${file.name}: files must be 10 MB or smaller.`;
    else if (attachments.length < remaining) {
      attachments.push({ id: globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random()}`, name: file.name, file });
    } else error = `You can attach up to ${MAX_CHAT_ATTACHMENTS} items.`;
  }
  return { attachments, error };
}

export function ImageLightbox({ src, name, onClose }) {
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const pointers = useRef(new Map());
  const lastPanPoint = useRef(null);
  const pinchDistance = useRef(null);
  const closeButton = useRef(null);

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeButton.current?.focus();
    const closeOnEscape = (event) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [onClose]);
  useEffect(() => {
    if (zoom === 1) setPan({ x: 0, y: 0 });
  }, [zoom]);

  const reset = () => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  };
  const changeZoom = (amount) => setZoom((current) => clampZoom(current + amount));
  const onPointerDown = (event) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.current.size === 1) lastPanPoint.current = { x: event.clientX, y: event.clientY };
    if (pointers.current.size === 2) {
      const [first, second] = pointers.current.values();
      pinchDistance.current = distance(first, second);
    }
  };
  const onPointerMove = (event) => {
    if (!pointers.current.has(event.pointerId)) return;
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.current.size > 1) {
      const [first, second] = pointers.current.values();
      const nextDistance = distance(first, second);
      const previousDistance = pinchDistance.current;
      if (previousDistance) setZoom((current) => clampZoom(current * nextDistance / previousDistance));
      pinchDistance.current = nextDistance;
      return;
    }
    if (zoom <= 1 || !lastPanPoint.current) return;
    const deltaX = event.clientX - lastPanPoint.current.x;
    const deltaY = event.clientY - lastPanPoint.current.y;
    lastPanPoint.current = { x: event.clientX, y: event.clientY };
    setPan((current) => ({ x: current.x + deltaX, y: current.y + deltaY }));
  };
  const onPointerEnd = (event) => {
    pointers.current.delete(event.pointerId);
    if (pointers.current.size < 2) pinchDistance.current = null;
    lastPanPoint.current = pointers.current.size === 1
      ? [...pointers.current.values()][0]
      : null;
  };

  return createPortal((
    <div className="image-lightbox" role="dialog" aria-modal="true" aria-label={`Image preview: ${name}`} onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <header className="image-lightbox-toolbar">
        <b title={name}>{name}</b>
        <div>
          <button type="button" aria-label="Zoom out" disabled={zoom <= 1} onClick={() => changeZoom(-0.5)}>−</button>
          <span>{Math.round(zoom * 100)}%</span>
          <button type="button" aria-label="Zoom in" disabled={zoom >= 5} onClick={() => changeZoom(0.5)}>+</button>
          <button type="button" onClick={reset}>Reset</button>
          <a href={src} target="_blank" rel="noopener noreferrer">Open original</a>
          <button ref={closeButton} type="button" aria-label="Close image preview" onClick={onClose}>×</button>
        </div>
      </header>
      <div
        className={`image-lightbox-stage${zoom > 1 ? " zoomed" : ""}`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
        onWheel={(event) => { event.preventDefault(); changeZoom(event.deltaY < 0 ? 0.25 : -0.25); }}
        onDoubleClick={() => zoom === 1 ? setZoom(2) : reset()}
      >
        <img src={src} alt={name} draggable="false" style={{ transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})` }} />
      </div>
      <p className="image-lightbox-hint">Pinch or scroll to zoom · Drag to pan · Double-click to reset</p>
    </div>
  ), document.body);
}

function PendingFile({ attachment, onRemove }) {
  const [src, setSrc] = useState("");
  const [viewOpen, setViewOpen] = useState(false);
  const file = attachment.file;
  const isImage = file.type.startsWith("image/");
  useEffect(() => {
    if (!file || !isImage) return undefined;
    const objectUrl = URL.createObjectURL(file);
    setSrc(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [file, isImage]);

  return (
    <div className="chat-pending-file">
      {isImage && src
        ? <button type="button" className="chat-pending-image" onClick={() => setViewOpen(true)} aria-label={`Preview ${attachment.name}`}><img src={src} alt="" /></button>
        : <span className="chat-pending-document" aria-hidden="true">PDF</span>}
      <span className="chat-pending-file-copy"><b>{attachment.name}</b><small>{fileSize(file.size)}</small></span>
      <button type="button" className="chat-pending-remove" onClick={() => onRemove(attachment.id)} aria-label={`Remove ${attachment.name}`}>×</button>
      {viewOpen && <ImageLightbox src={src} name={attachment.name} onClose={() => setViewOpen(false)} />}
    </div>
  );
}

export function ChatAttachmentButton({ disabled, onFiles }) {
  return (
    <label className="chat-attach-button" title="Attach images or PDFs" aria-label="Attach images or PDFs">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 12.5 14.2 6a4 4 0 0 1 5.7 5.7l-8.5 8.5a6 6 0 0 1-8.5-8.5l8.6-8.6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
      <span>Attach</span>
      <input type="file" accept="image/jpeg,image/png,image/webp,.pdf,application/pdf" multiple aria-label="Attach images or PDFs" onChange={(event) => { onFiles(Array.from(event.currentTarget.files || [])); event.currentTarget.value = ""; }} disabled={disabled} />
    </label>
  );
}

export function ChatPendingAttachments({ attachments, onRemove }) {
  if (!attachments.length) return null;
  return <div className="chat-pending-attachments" aria-label="Attachments to send">
    {attachments.map((attachment) => <PendingFile key={attachment.id} attachment={attachment} onRemove={onRemove} />)}
  </div>;
}

export function MessageMedia({ attachments = [] }) {
  if (!attachments.length) return null;
  return <div className="chat-message-media" aria-label="Message attachments">
    {attachments.map((attachment) => {
      const isImage = isImageAttachment(attachment);
      if (!attachment.url && !attachment.file) return <span key={attachment.id} className="chat-media-unavailable">{attachment.name} · unavailable</span>;
      return isImage
        ? <MessageImage key={attachment.id} attachment={attachment} />
        : <MessageFile key={attachment.id} attachment={attachment} />;
    })}
  </div>;
}

function MessageFile({ attachment }) {
  const [fileUrl, setFileUrl] = useState("");
  useEffect(() => {
    if (!attachment.file) return undefined;
    const objectUrl = URL.createObjectURL(attachment.file);
    setFileUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [attachment.file]);
  const url = attachment.url || fileUrl;
  return url
    ? <a className="chat-media-file" href={url} target="_blank" rel="noopener noreferrer"><span>PDF</span><b>{attachment.name}</b><small>Open file ↗</small></a>
    : <span className="chat-media-unavailable">{attachment.name} · unavailable</span>;
}

function MessageImage({ attachment }) {
  const [viewOpen, setViewOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  const [fileUrl, setFileUrl] = useState("");
  useEffect(() => {
    setFailed(false);
    if (!attachment.file) {
      setFileUrl("");
      return undefined;
    }
    const objectUrl = URL.createObjectURL(attachment.file);
    setFileUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [attachment.url, attachment.file]);
  const src = attachment.url || fileUrl;
  if (!src) return <span className="chat-media-unavailable">{attachment.name} · preview unavailable</span>;
  if (failed) return <span className="chat-media-unavailable">{attachment.name} · preview unavailable</span>;
  return <>
    <button type="button" className="chat-media-image" onClick={() => setViewOpen(true)} aria-label={`View full image: ${attachment.name}`}>
      <img src={src} alt={attachment.name} loading="lazy" onError={() => setFailed(true)} />
    </button>
    {viewOpen && <ImageLightbox src={src} name={attachment.name} onClose={() => setViewOpen(false)} />}
  </>;
}
