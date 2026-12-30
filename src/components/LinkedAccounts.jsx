import { useEffect, useRef, useState } from "react";
import { getDeviceName, hashQrSecret, parseQrSignInPayload } from "../lib/qrSignIn.js";
import { Icon } from "./ui.jsx";

const ROLE_NAMES = {
  doctor: "Doctor workspace",
  lab: "Laboratory workspace",
  pharmacy: "Pharmacy workspace",
  admin: "Administrator workspace",
};

function formatDate(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Date unavailable" : date.toLocaleString();
}

export default function LinkedAccounts({ client, authUserId }) {
  const videoRef = useRef(null);
  const [devices, setDevices] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [pairing, setPairing] = useState(null);
  const [resolvingPairing, setResolvingPairing] = useState(false);
  const [confirmingDeviceId, setConfirmingDeviceId] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const loadDevices = async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const { data, error: listError } = await client.rpc("list_my_linked_devices");
      if (listError) throw listError;
      setDevices(data || []);
      setError("");
    } catch (caught) {
      setError(caught.message || "Could not load linked devices.");
    } finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => { void loadDevices(); }, [authUserId, client]);

  useEffect(() => {
    if (!cameraOpen) return undefined;
    let active = true;
    let controls;
    let reader;
    const startCamera = async () => {
      try {
        if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
          throw new Error("Camera access requires this app to be opened over a secure HTTPS connection.");
        }
        const { BrowserQRCodeReader } = await import("@zxing/browser");
        if (!active || !videoRef.current) return;
        reader = new BrowserQRCodeReader();
        controls = await reader.decodeFromConstraints(
          { audio: false, video: { facingMode: { ideal: "environment" } } },
          videoRef.current,
          (result) => {
            if (!result || !active) return;
            active = false;
            controls?.stop();
            setCameraOpen(false);
            try {
              const qrPayload = parseQrSignInPayload(result.getText());
              setResolvingPairing(true);
              void (async () => {
                try {
                  const approvalSecretHash = await hashQrSecret(qrPayload.approval_secret);
                  const { data: details, error: detailsError } = await client.rpc("get_qr_signin_request_details", {
                    p_pairing_id: qrPayload.pairing_id,
                    p_approval_secret_hash: approvalSecretHash,
                  });
                  if (detailsError) throw detailsError;
                  const request = Array.isArray(details) ? details[0] : details;
                  if (!request) throw new Error("This QR sign-in request is expired, invalid, or already approved.");
                  setPairing({ ...qrPayload, ...request, approvalSecretHash });
                  setNotice("");
                  setError("");
                } catch (caught) {
                  setError(caught.message || "Could not verify this QR sign-in request.");
                } finally {
                  setResolvingPairing(false);
                }
              })();
            } catch (caught) {
              setError(caught.message || "This QR code could not be read.");
            }
          },
        );
        if (!active) controls.stop();
      } catch (caught) {
        if (active) {
          setCameraOpen(false);
          setError(caught.message || "Could not open your camera. Check camera permission and try again.");
        }
      }
    };
    void startCamera();
    return () => {
      active = false;
      controls?.stop();
      if (typeof reader?.reset === "function") reader.reset();
    };
  }, [cameraOpen, client]);

  useEffect(() => {
    let active = true;
    const refreshOnVisibility = () => {
      if (document.visibilityState === "visible") void loadDevices(true);
    };
    const poll = window.setInterval(() => {
      if (document.visibilityState === "visible") void loadDevices(true);
    }, 10000);
    window.addEventListener("focus", refreshOnVisibility);
    document.addEventListener("visibilitychange", refreshOnVisibility);
    const channel = client.channel(`linked-devices:${authUserId}`)
      .on("postgres_changes", {
        event: "*",
        schema: "public",
        table: "account_linked_devices",
        filter: `user_id=eq.${authUserId}`,
      }, () => { void loadDevices(true); })
      .subscribe((status) => {
        if (!active) return;
        if (status === "SUBSCRIBED") {
          setError("");
          return;
        }
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          setError("Live WebSocket updates are unavailable. The device list is checking every 10 seconds.");
        }
      });
    return () => {
      active = false;
      window.clearInterval(poll);
      window.removeEventListener("focus", refreshOnVisibility);
      document.removeEventListener("visibilitychange", refreshOnVisibility);
      client.removeChannel(channel);
    };
  }, [authUserId, client]);

  const beginScan = () => {
    setError("");
    setNotice("");
    setPairing(null);
    setCameraOpen(true);
  };

  const approve = async () => {
    if (!pairing || busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const { data: deviceId, error: approveError } = await client.rpc("approve_qr_signin_request", {
        p_pairing_id: pairing.pairing_id,
        p_approval_secret_hash: pairing.approvalSecretHash,
      });
      if (approveError) throw approveError;
      if (!deviceId) throw new Error("The sign-in approval could not be confirmed.");
      setNotice(`Sign-in approved for ${pairing.device_name}. The browser will appear here once it finishes signing in.`);
      setPairing(null);
      await loadDevices();
    } catch (caught) {
      setError(caught.message || "Could not approve this sign-in request.");
    } finally {
      setBusy(false);
    }
  };

  const revoke = async (deviceId) => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const { error: revokeError } = await client.rpc("revoke_my_linked_device", { p_device_id: deviceId });
      if (revokeError) throw revokeError;
      setConfirmingDeviceId("");
      setNotice("The device was removed. Its current access token may remain valid until that token expires.");
      let signingOutCurrentDevice = false;
      try {
        const currentMarker = JSON.parse(localStorage.getItem("roseheal.qr-linked-device") || "null");
        if (currentMarker?.deviceId === deviceId) {
          localStorage.removeItem("roseheal.qr-linked-device");
          signingOutCurrentDevice = true;
        }
      } catch (storageError) {
        console.error("Could not clear this device's linked-session marker:", storageError);
      }
      await loadDevices();
      if (signingOutCurrentDevice) await client.auth.signOut({ scope: "local" });
    } catch (caught) {
      setError(caught.message || "Could not remove this linked device.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="linked-accounts">
      <div className="linked-accounts-heading">
        <span className="linked-accounts-icon"><Icon n="scan" s={19} /></span>
        <div><h3 className="serif">Linked devices</h3><p>Approve sign-in on a new browser and manage devices connected to this account.</p></div>
      </div>
      <button type="button" className="btn linked-device-start" onClick={beginScan} disabled={busy || cameraOpen || resolvingPairing}>
        <Icon n="scan" s={17} /> Link a device
      </button>
      {cameraOpen && <div className="linked-camera-panel">
        <video ref={videoRef} className="linked-camera-view" muted playsInline aria-label="Camera preview for scanning a RoseHeal sign-in QR code" />
        <p>Point your camera at the QR code shown on the browser you want to link.</p>
        <button type="button" className="btn line sm" onClick={() => setCameraOpen(false)}>Cancel scan</button>
      </div>}
      {resolvingPairing && <p className="muted" role="status">Verifying the sign-in request…</p>}
      {pairing && <div className="linked-approval">
        <span className="eyebrow">SIGN-IN APPROVAL</span>
        <b>{pairing.device_name}</b>
        <span>Requesting access to your {ROLE_NAMES[pairing.role]}.</span>
        <p>Only approve if you opened the QR sign-in screen yourself. This code expires shortly and can be used once.</p>
        <div className="linked-approval-actions">
          <button type="button" className="btn line sm" disabled={busy} onClick={() => setPairing(null)}>Not now</button>
          <button type="button" className="btn sm" disabled={busy} onClick={approve}>{busy ? "Approving…" : "Approve sign-in"}</button>
        </div>
      </div>}
      {notice && <p className="linked-accounts-notice" role="status">{notice}</p>}
      {error && <p className="attachment-error" role="alert">{error}</p>}
      <div className="linked-device-list" aria-live="polite">
        {loading ? <p className="muted">Loading linked devices…</p>
          : devices.length === 0 ? <p className="muted">No linked devices yet. Sign in with a QR code to securely connect another browser.</p>
            : devices.map((device) => (
              <article className={`linked-device-row${device.revoked_at ? " revoked" : ""}`} key={device.device_id}>
                <span className="linked-device-symbol"><Icon n="scan" s={18} /></span>
                <div className="linked-device-copy">
                  <b>{device.device_name}</b>
                  <span>{ROLE_NAMES[device.portal_role] || "RoseHeal workspace"}{device.is_current ? " · This device" : ""}</span>
                  <small>{device.revoked_at ? `Removed ${formatDate(device.revoked_at)}` : device.last_seen_at ? `Last linked ${formatDate(device.last_seen_at)}` : "Sign-in approved · waiting for browser"}</small>
                </div>
                {device.revoked_at
                  ? <span className="linked-device-state">Removed</span>
                  : confirmingDeviceId === device.device_id ? <div className="linked-device-confirm">
                    <span>Remove this device? Its current access token may remain valid until expiry.</span>
                    <button type="button" className="admin-remove" disabled={busy} onClick={() => revoke(device.device_id)}>{busy ? "Removing…" : "Confirm"}</button>
                    <button type="button" className="lnk" disabled={busy} onClick={() => setConfirmingDeviceId("")}>Keep</button>
                  </div>
                    : <button type="button" className="admin-remove" disabled={busy} onClick={() => setConfirmingDeviceId(device.device_id)}>Remove</button>}
              </article>
            ))}
      </div>
      {!loading && devices.length > 0 && <button type="button" className="lnk linked-device-refresh" disabled={busy} onClick={() => void loadDevices()}>Refresh device list</button>}
    </section>
  );
}
