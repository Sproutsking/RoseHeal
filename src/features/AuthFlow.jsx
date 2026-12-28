import { useState } from "react";
import { AUTH, ROLES } from "../data/config.js";
import { AuthIcon, Icon, ThemeToggle } from "../components/ui.jsx";
import QrSignInModal from "../components/QrSignInModal.jsx";

export default function AuthFlow({
  step,
  role,
  error,
  checking,
  authReady = true,
  theme,
  setTheme,
  onSelectRole,
  onBackToRoles,
  onUseDifferentId,
  onSignIn,
  onPasswordSignIn,
  allowedRoles = ROLES,
  client,
}) {
  const [passwordMode, setPasswordMode] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [qrSignInOpen, setQrSignInOpen] = useState(false);
  return (
    <div className="entry">
      <div className="wrap">
        <header className="bar"><div className="brand"><span className="mark" />RoseHeal</div><ThemeToggle theme={theme} setTheme={setTheme} /></header>
        {step === "role" && (
          <>
            <div className="hero"><p>{allowedRoles.length === 1 && allowedRoles[0].key === "doctor" ? "A more connected way to care." : allowedRoles.length === 2 ? "Fastgate and Albany on one thread." : "Doctors, labs and pharmacies on one thread."}</p></div>
            <div className={`roles roles-${allowedRoles.length}`}>
              {allowedRoles.map((item) => (
                <button key={item.key} className="role" onClick={() => onSelectRole(item)}>
                  <img className="role-photo" src={item.image} alt="" aria-hidden="true" loading="eager" />
                  <div><b>{item.key === "doctor" ? "Doctor" : item.name}</b></div>
                </button>
              ))}
            </div>
            {error && <p role="alert" className="st warn auth-error">{error}</p>}
          </>
        )}
        {step === "auth" && role && (
          <div className="solo"><div className="gate">
            <div className="gtop"><button className="ghost" onClick={role.key === "doctor" ? onBackToRoles : onUseDifferentId}>Back</button><div className="dots" aria-label="Sign-in step"><i className="on" /></div></div>
            <span className="pill lg"><Icon n="shield" s={16} />{role.key === "doctor" ? "Doctor registration" : "Partner account"}</span>
            <h2 className="serif">{role.key === "doctor" ? "Sign in or create your doctor account" : "Sign in to your partner account"}</h2>
            {role.key === "doctor" && <p className="note">Your doctor workspace opens as soon as you sign in. MDCN registration is optional and can be added later.</p>}
            {!authReady && <p className="note" role="status">Preparing secure sign-in…</p>}
            <button type="button" className="qr-signin-entry" disabled={!authReady || checking} onClick={() => setQrSignInOpen(true)}>
              <span className="qr-signin-entry-icon"><Icon n="scan" s={19} /></span>
              <span><b>Sign in with QR code</b><small>Approve from your signed-in phone</small></span>
              <span className="qr-signin-entry-arrow" aria-hidden="true">→</span>
            </button>
            {passwordMode
              ? <form className="auth auth-password" onSubmit={(event) => { event.preventDefault(); onPasswordSignIn(email.trim(), password); }}>
                <label className="field"><span className="lbl">Account email</span><input className="in" type="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)} /></label>
                <label className="field"><span className="lbl">Password</span><input className="in" type="password" autoComplete="current-password" required value={password} onChange={(event) => setPassword(event.target.value)} /></label>
                <button className="btn wide" type="submit" disabled={!authReady || checking || !email.trim() || !password}>{!authReady ? "Preparing sign-in…" : checking ? "Signing in…" : "Sign in with password"}</button>
              </form>
              : <div className="auth">{AUTH.map((provider) => (<button key={provider} disabled={!authReady || checking} onClick={() => onSignIn(provider)}><AuthIcon provider={provider} />Continue with {provider}</button>))}</div>}
            <button type="button" className="lnk" onClick={() => setPasswordMode(!passwordMode)}>{passwordMode ? "Use another sign-in method" : "Sign in with email and password"}</button>
            {role.key !== "doctor" && <p className="note">Partner accounts are provisioned by a RoseHeal administrator.</p>}
            {error && <p role="alert" className="st warn">{error}</p>}
          </div></div>
        )}
      </div>
      {qrSignInOpen && client && role && <QrSignInModal client={client} role={role.key} onClose={() => setQrSignInOpen(false)} />}
    </div>
  );
}
