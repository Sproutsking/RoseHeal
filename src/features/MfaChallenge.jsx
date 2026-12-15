import { useState } from "react";
import { Icon, ThemeToggle } from "../components/ui.jsx";

export default function MfaChallenge({ client, onVerified, onSignOut, externalError, theme, setTheme }) {
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const verify = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const { data: factors, error: listError } = await client.auth.mfa.listFactors();
      if (listError) throw listError;
      const factor = factors.totp.find((item) => item.status === "verified");
      if (!factor) throw new Error("No verified authenticator is linked to this account. Contact support.");
      const { data: challenge, error: challengeError } = await client.auth.mfa.challenge({ factorId: factor.id });
      if (challengeError) throw challengeError;
      const { error: verifyError } = await client.auth.mfa.verify({
        factorId: factor.id,
        challengeId: challenge.id,
        code: code.trim(),
      });
      if (verifyError) throw verifyError;
      onVerified();
    } catch (caught) {
      setError(caught.message || "The code could not be verified. Try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="entry"><div className="wrap"><header className="bar"><div className="brand"><span className="mark" />RoseHeal</div><ThemeToggle theme={theme} setTheme={setTheme} /></header><div className="solo"><form className="gate security-setup" onSubmit={verify}>
      <span className="pill ok lg">Two-factor authentication</span>
      <h2 className="serif">Verify it’s you</h2>
      <p className="note">Enter the current six-digit code from your authenticator app.</p>
      <label className="field"><span className="lbl">Authenticator code</span><input className="in" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))} /></label>
      {externalError && <p className="attachment-error" role="alert">{externalError}</p>}
      {error && <p className="attachment-error" role="alert">{error}</p>}
      <button className="btn wide" type="submit" disabled={busy || code.length !== 6}>{busy ? "Verifying…" : "Verify and continue"}</button>
      <button className="btn wide signout-button" type="button" onClick={onSignOut}><Icon n="logout" s={18} />Sign out</button>
    </form></div></div></div>
  );
}
