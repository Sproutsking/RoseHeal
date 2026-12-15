import { useCallback, useEffect, useState } from "react";
import { Icon, ThemeToggle } from "../components/ui.jsx";

const isExpiredJwtError = (error) => /jwt expired|token is expired|expired token/i.test(error?.message || "");

export default function AdminMfaGate({ client, onVerified, onSignOut, externalError, theme, setTheme }) {
  const [factor, setFactor] = useState(null);
  const [code, setCode] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const loadFactors = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      let { data, error: listError } = await client.auth.mfa.listFactors();
      if (listError && isExpiredJwtError(listError)) {
        const { data: refreshed, error: refreshError } = await client.auth.refreshSession();
        if (refreshError || !refreshed.session) {
          await onSignOut("Your administrator session expired. Please sign in again.");
          return;
        }
        ({ data, error: listError } = await client.auth.mfa.listFactors());
      }
      if (listError && isExpiredJwtError(listError)) {
        await onSignOut("Your administrator session expired. Please sign in again.");
        return;
      }
      if (listError) throw listError;
      const factors = data.all || [];
      setFactor(factors.find((item) => item.factor_type === "totp" && item.status === "verified")
        || factors.find((item) => item.factor_type === "totp" && item.status === "unverified")
        || null);
    } catch (caught) {
      setError(caught.message || "Could not load administrator authentication factors.");
    } finally {
      setLoading(false);
    }
  }, [client, onSignOut]);

  useEffect(() => {
    loadFactors();
  }, [loadFactors]);

  const enroll = async () => {
    const { data, error: enrollError } = await client.auth.mfa.enroll({
      factorType: "totp",
      friendlyName: "RoseHeal administrator authenticator",
    });
    if (enrollError) throw enrollError;
    setFactor(data);
    setCode("");
  };

  const restartEnrollment = async () => {
    setBusy(true);
    setError("");
    try {
      const { error: removeError } = await client.auth.mfa.unenroll({ factorId: factor.id });
      if (removeError) throw removeError;
      setFactor(null);
      await enroll();
    } catch (caught) {
      setError(caught.message || "Could not restart authenticator enrollment.");
    } finally {
      setBusy(false);
    }
  };

  const verify = async (event) => {
    event.preventDefault();
    if (!factor?.id || code.length !== 6) return;
    setBusy(true);
    setError("");
    try {
      const { data: challenge, error: challengeError } = await client.auth.mfa.challenge({ factorId: factor.id });
      if (challengeError) throw challengeError;
      const { error: verifyError } = await client.auth.mfa.verify({
        factorId: factor.id,
        challengeId: challenge.id,
        code,
      });
      if (verifyError) throw verifyError;
      const { data: context, error: contextError } = await client.rpc("admin_get_context");
      if (contextError) throw contextError;
      if (!context?.can_view_dashboard || context.mfa_required) {
        throw new Error("Administrator multi-factor verification did not complete. Try again.");
      }
      await onVerified(context);
    } catch (caught) {
      setError(caught.message || "The authenticator code could not be verified.");
    } finally {
      setBusy(false);
    }
  };

  const qrCode = factor?.totp?.qr_code;
  const qrSource = qrCode?.startsWith("data:")
    ? qrCode
    : qrCode ? `data:image/svg+xml,${encodeURIComponent(qrCode)}` : "";
  const verified = factor?.status === "verified";
  const canVerify = Boolean(factor?.id && code.length === 6);

  return (
    <div className="cl" data-theme={theme}>
      <div className="entry admin-entry">
        <div className="wrap">
          <header className="bar"><div className="brand"><span className="mark" />RoseHeal</div><ThemeToggle theme={theme} setTheme={setTheme} /></header>
          <div className="solo"><section className="gate security-setup">
            <span className="pill ok lg">Administrator security</span>
            <h2 className="serif">Authenticator verification required</h2>
            <p className="note">Administrator access and every privileged database operation require a verified authenticator code.</p>
            {loading ? <p className="note">Checking your authenticator…</p> : !factor && error ? (
              <button className="btn wide" disabled={busy} onClick={loadFactors}>{busy ? "Checking…" : "Retry authenticator check"}</button>
            ) : !factor ? (
              <button className="btn wide" disabled={busy} onClick={async () => {
                setBusy(true);
                setError("");
                try {
                  await enroll();
                } catch (caught) {
                  setError(caught.message || "Could not start authenticator enrollment.");
                } finally {
                  setBusy(false);
                }
              }}>{busy ? "Starting setup…" : "Set up an authenticator"}</button>
            ) : factor.status === "unverified" && !qrSource ? (
              <button className="btn wide" disabled={busy} onClick={restartEnrollment}>{busy ? "Restarting…" : "Restart incomplete authenticator setup"}</button>
            ) : (
              <form className="auth-password" onSubmit={verify}>
                {!verified && <><img className="totp-qr" src={qrSource} alt="Scan this QR code with your authenticator app" /><p className="note">If you cannot scan the QR code, enter this secret into your authenticator app: <code>{factor.totp.secret}</code></p></>}
                <label className="field"><span className="lbl">{verified ? "Authenticator code" : "Verify authenticator code"}</span><input className="in" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))} /></label>
                <button className="btn wide" type="submit" disabled={busy || !canVerify}>{busy ? "Verifying…" : verified ? "Verify and continue" : "Confirm authenticator and continue"}</button>
              </form>
            )}
            {(externalError || error) && <p role="alert" className="st warn">{error || externalError}</p>}
            <button type="button" className="btn wide signout-button" disabled={busy} onClick={onSignOut}><Icon n="logout" s={18} />Sign out</button>
          </section></div>
        </div>
      </div>
    </div>
  );
}
