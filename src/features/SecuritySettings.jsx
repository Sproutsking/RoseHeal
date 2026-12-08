import { useState } from "react";

export default function SecuritySettings({ client, securityMethod, onSecurityMethodChange }) {
  const [factor, setFactor] = useState(null);
  const [code, setCode] = useState("");
  const [disableRequested, setDisableRequested] = useState(false);
  const [disableCode, setDisableCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const enabled = ["authenticator", "both"].includes(securityMethod);

  const run = async (operation) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await operation();
    } catch (caught) {
      setError(caught.message || "Could not update your security settings.");
    } finally {
      setBusy(false);
    }
  };

  const startEnrollment = () => run(async () => {
    const { data, error: enrollError } = await client.auth.mfa.enroll({
      factorType: "totp",
      friendlyName: "RoseHeal authenticator",
    });
    if (enrollError) throw enrollError;
    setFactor(data);
  });

  const verifyEnrollment = () => run(async () => {
    const { data: challenge, error: challengeError } = await client.auth.mfa.challenge({
      factorId: factor.id,
    });
    if (challengeError) throw challengeError;
    const { error: verifyError } = await client.auth.mfa.verify({
      factorId: factor.id,
      challengeId: challenge.id,
      code,
    });
    if (verifyError) throw verifyError;
    await onSecurityMethodChange("authenticator");
    setFactor(null);
    setCode("");
    setNotice("Authenticator protection is enabled.");
  });

  const disableAuthenticator = () => run(async () => {
    const { data, error: factorsError } = await client.auth.mfa.listFactors();
    if (factorsError) throw factorsError;
    const verifiedFactor = (data.all || []).find((item) => item.factor_type === "totp" && item.status === "verified");
    if (!verifiedFactor) throw new Error("No verified authenticator was found. Refresh the page and check your security settings.");
    const { data: challenge, error: challengeError } = await client.auth.mfa.challenge({ factorId: verifiedFactor.id });
    if (challengeError) throw challengeError;
    const { error: verifyError } = await client.auth.mfa.verify({
      factorId: verifiedFactor.id,
      challengeId: challenge.id,
      code: disableCode,
    });
    if (verifyError) throw verifyError;
    await onSecurityMethodChange(null);
    const { error: unenrollError } = await client.auth.mfa.unenroll({ factorId: verifiedFactor.id });
    if (unenrollError) throw new Error(`Authenticator protection is disabled, but the authenticator could not be removed: ${unenrollError.message}`);
    setDisableRequested(false);
    setDisableCode("");
    setNotice("Authenticator protection is disabled. Your sign-in provider is unchanged.");
  });

  const qrCode = factor?.totp?.qr_code;
  const qrSource = qrCode?.startsWith("data:")
    ? qrCode
    : qrCode ? `data:image/svg+xml,${encodeURIComponent(qrCode)}` : "";

  return (
    <section className="security-preferences" aria-labelledby="security-preferences-title">
      <h2 className="serif" id="security-preferences-title">Additional security</h2>
      <p className="muted">Your sign-in provider remains your primary sign-in method. An authenticator is optional and never blocks account approval or workspace access.</p>
      {enabled ? (
        <>
          <p className="st ok">Authenticator protection is enabled.</p>
          {!disableRequested ? (
            <button type="button" className="btn line sm" disabled={busy} onClick={() => setDisableRequested(true)}>Disable authenticator</button>
          ) : (
            <>
              <label className="field">
                <span className="lbl">Enter your current authenticator code to disable protection</span>
                <input className="in" inputMode="numeric" autoComplete="one-time-code" value={disableCode} onChange={(event) => setDisableCode(event.target.value.replace(/\D/g, "").slice(0, 6))} />
              </label>
              <button type="button" className="btn line sm" disabled={busy || disableCode.length !== 6} onClick={disableAuthenticator}>{busy ? "Verifying…" : "Verify and disable"}</button>
              <button type="button" className="lnk" disabled={busy} onClick={() => { setDisableRequested(false); setDisableCode(""); }}>Cancel</button>
            </>
          )}
        </>
      ) : factor ? (
        <>
          <img className="security-settings-qr" src={qrSource} alt="Scan this QR code with your authenticator app" />
          <p className="note">If you cannot scan the QR code, enter this setup key in your authenticator app: <code>{factor.totp.secret}</code></p>
          <label className="field">
            <span className="lbl">Six-digit authenticator code</span>
            <input className="in" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))} />
          </label>
          <button type="button" className="btn sm" disabled={busy || code.length !== 6} onClick={verifyEnrollment}>{busy ? "Verifying…" : "Enable authenticator"}</button>
          <button type="button" className="lnk" disabled={busy} onClick={() => { setFactor(null); setCode(""); }}>Cancel setup</button>
        </>
      ) : (
        <button type="button" className="btn line sm" disabled={busy} onClick={startEnrollment}>{busy ? "Starting setup…" : "Set up an authenticator"}</button>
      )}
      {error && <p className="attachment-error" role="alert">{error}</p>}
      {notice && <p className="muted" role="status">{notice}</p>}
    </section>
  );
}
