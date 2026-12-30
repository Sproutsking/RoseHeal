import { useEffect, useRef, useState } from "react";
import QRCode from "qrcode";
import { authReturnPathForRole } from "../lib/authRedirect.js";
import { createQrSecret, getDeviceName, hashQrSecret } from "../lib/qrSignIn.js";
import { Icon } from "./ui.jsx";

const pause = (milliseconds) => new Promise((resolve) => window.setTimeout(resolve, milliseconds));

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("The RoseHeal QR logo could not be loaded."));
    image.src = src;
  });
}

async function createQrImage(payload) {
  const qrDataUrl = await QRCode.toDataURL(payload, {
    errorCorrectionLevel: "H",
    margin: 2,
    width: 280,
    color: { dark: "#102034", light: "#ffffff" },
  });
  const [qrImage, logoImage] = await Promise.all([
    loadImage(qrDataUrl),
    loadImage("/roseheal-icon-192.png"),
  ]);
  const canvas = document.createElement("canvas");
  canvas.width = 280;
  canvas.height = 280;
  const context = canvas.getContext("2d");
  context.drawImage(qrImage, 0, 0, 280, 280);
  context.fillStyle = "#ffffff";
  context.beginPath();
  context.roundRect(108, 108, 64, 64, 12);
  context.fill();
  context.drawImage(logoImage, 116, 116, 48, 48);
  return canvas.toDataURL("image/png");
}

async function getFunctionError(error) {
  if (error?.context instanceof Response) {
    try {
      const body = await error.context.clone().json();
      if (typeof body?.error === "string") return body.error;
    } catch {
      return error.message || "Could not check the QR sign-in request.";
    }
  }
  return error?.message || "Could not check the QR sign-in request.";
}

export default function QrSignInModal({ client, role, onClose }) {
  const closeRef = useRef(null);
  const onCloseRef = useRef(onClose);
  const pairingRef = useRef(null);
  const statusRef = useRef("preparing");
  const [qrImage, setQrImage] = useState("");
  const [expiresAt, setExpiresAt] = useState(0);
  const [secondsLeft, setSecondsLeft] = useState(180);
  const [status, setStatus] = useState("preparing");
  const [error, setError] = useState("");

  useEffect(() => { onCloseRef.current = onClose; }, [onClose]);
  useEffect(() => { statusRef.current = status; }, [status]);

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeRef.current?.focus();
    const closeOnEscape = (event) => {
      if (event.key === "Escape") closeModal();
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, []);

  const closeModal = () => {
    const pairing = pairingRef.current;
    if (pairing && statusRef.current !== "complete") {
      client.rpc("cancel_qr_signin_request", {
        p_pairing_id: pairing.pairingId,
        p_poll_secret_hash: pairing.pollSecretHash,
      }).then(({ error: cancelError }) => {
        if (cancelError) console.error("Could not cancel the QR sign-in request:", cancelError);
      }).catch((cancelError) => console.error("Could not cancel the QR sign-in request:", cancelError));
    }
    onCloseRef.current();
  };

  useEffect(() => {
    let active = true;
    const start = async () => {
      try {
        const approvalSecret = createQrSecret();
        const pollSecret = createQrSecret();
        const [approvalSecretHash, pollSecretHash] = await Promise.all([
          hashQrSecret(approvalSecret),
          hashQrSecret(pollSecret),
        ]);
        const deviceName = getDeviceName();
        const { data, error: createError } = await client.rpc("create_qr_signin_request", {
          p_approval_secret_hash: approvalSecretHash,
          p_poll_secret_hash: pollSecretHash,
          p_role: role,
          p_device_name: deviceName,
        });
        if (createError) throw createError;
        const pairing = Array.isArray(data) ? data[0] : data;
        if (!pairing?.pairing_id || !pairing?.expires_at) {
          throw new Error("The secure sign-in request could not be created.");
        }
        pairingRef.current = { pairingId: pairing.pairing_id, pollSecretHash };
        if (!active) {
          const { error: cancelError } = await client.rpc("cancel_qr_signin_request", {
            p_pairing_id: pairing.pairing_id,
            p_poll_secret_hash: pollSecretHash,
          });
          if (cancelError) console.error("Could not cancel the QR sign-in request:", cancelError);
          return;
        }
        const payload = JSON.stringify({
          version: 1,
          pairing_id: pairing.pairing_id,
          approval_secret: approvalSecret,
        });
        const image = await createQrImage(payload);
        if (!active) return;
        const expiry = new Date(pairing.expires_at).getTime();
        setQrImage(image);
        setExpiresAt(expiry);
        setStatus("waiting");

        while (active && Date.now() < expiry) {
          setSecondsLeft(Math.max(0, Math.ceil((expiry - Date.now()) / 1000)));
          await pause(1600);
          if (!active) return;
          const { data: result, error: pollError } = await client.functions.invoke("qr-signin", {
            body: { pairing_id: pairing.pairing_id, poll_secret: pollSecret },
          });
          if (!active) return;
          if (pollError) throw new Error(await getFunctionError(pollError));
          if (result?.status === "pending") continue;
          if (result?.status === "expired" || result?.status === "used" || result?.status === "revoked") {
            setStatus(result.status);
            return;
          }
          if (result?.status !== "approved" || result.role !== role || !result.token_hash || !result.device_id) {
            throw new Error("The sign-in approval response was invalid. Close this window and try again.");
          }

          setStatus("signing-in");
          const { data: otpData, error: otpError } = await client.auth.verifyOtp({
            token_hash: result.token_hash,
            type: "email",
          });
          if (otpError) throw otpError;
          if (!otpData.session?.user?.id) throw new Error("The browser session could not be established.");
          const { error: registerError } = await client.rpc("register_qr_linked_device_session", {
            p_device_id: result.device_id,
          });
          if (registerError) {
            const { error: revokeError } = await client.rpc("revoke_my_linked_device", {
              p_device_id: result.device_id,
            });
            if (revokeError) console.error("Could not revoke an incomplete QR-linked session:", revokeError);
            await client.auth.signOut({ scope: "local" });
            throw registerError;
          }
          try {
            localStorage.setItem("roseheal.qr-linked-device", JSON.stringify({
              deviceId: result.device_id,
              userId: otpData.session.user.id,
            }));
            window.dispatchEvent(new Event("roseheal:qr-device-linked"));
          } catch (storageError) {
            console.error("Could not save this linked-device marker:", storageError);
          }
          sessionStorage.setItem("carelink.requested_role", role);
          setStatus("complete");
          pairingRef.current = null;
          window.location.assign(authReturnPathForRole(role));
          return;
        }
        if (active) setStatus("expired");
      } catch (caught) {
        if (active) {
          setError(caught.message || "QR sign-in could not be started.");
          setStatus("error");
        }
      }
    };
    start();
    return () => { active = false; };
  }, [client, role]);

  useEffect(() => {
    if (status !== "waiting" || !expiresAt) return undefined;
    const timer = window.setInterval(() => {
      const remaining = Math.max(0, Math.ceil((expiresAt - Date.now()) / 1000));
      setSecondsLeft(remaining);
      if (!remaining) setStatus("expired");
    }, 1000);
    return () => window.clearInterval(timer);
  }, [expiresAt, status]);

  const title = status === "complete" ? "You’re signed in"
    : status === "expired" ? "QR code expired"
      : status === "revoked" ? "Request was cancelled"
        : status === "used" ? "Request already used"
          : "Sign in with your phone";

  return (
    <div className="qr-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) closeModal(); }}>
      <section className="qr-modal" role="dialog" aria-modal="true" aria-labelledby="qr-signin-title">
      <button ref={closeRef} type="button" className="qr-modal-close" aria-label="Close QR sign in" onClick={closeModal}><Icon n="x" /></button>
        <span className="qr-modal-mark"><Icon n="shield" s={20} /></span>
        <span className="eyebrow">SECURE DEVICE LINK</span>
        <h2 className="serif" id="qr-signin-title">{title}</h2>
        {status === "waiting" && <>
          <div className="qr-code-frame">{qrImage ? <img src={qrImage} alt={`QR code to sign in to the ${role} workspace`} /> : <span className="qr-code-skeleton" />}</div>
          <p className="qr-modal-instruction">On your phone, open <b>Profile → Linked devices → Link a device</b>, then scan this code.</p>
          <div className="qr-expiry"><span className="qr-live-dot" />Waiting for your approval <b>{Math.floor(secondsLeft / 60)}:{String(secondsLeft % 60).padStart(2, "0")}</b></div>
          <p className="qr-security-note">Only approve a sign-in you started. Scanning does not sign you in until you confirm on your phone.</p>
        </>}
        {status === "preparing" && <p className="qr-modal-instruction" role="status">Creating a private, short-lived sign-in code…</p>}
        {status === "signing-in" && <p className="qr-modal-instruction" role="status">Approval received. Securing this browser session…</p>}
        {status === "complete" && <p className="qr-modal-instruction" role="status">This browser is now linked to your account. Continue in your secure workspace.</p>}
        {status === "expired" && <p className="qr-modal-instruction">This code expired for your safety. Close this window and open a fresh QR code to try again.</p>}
        {status === "revoked" && <p className="qr-modal-instruction">The phone cancelled this sign-in request. Close this window and try again if you still need access.</p>}
        {status === "used" && <p className="qr-modal-instruction">This one-time sign-in request has already been used. Start a new request.</p>}
        {status === "error" && <p className="qr-modal-error" role="alert">{error}</p>}
        {status !== "waiting" && status !== "preparing" && status !== "signing-in" && <button type="button" className="btn qr-modal-action" onClick={closeModal}>{status === "complete" ? "Close" : "Got it"}</button>}
      </section>
    </div>
  );
}
