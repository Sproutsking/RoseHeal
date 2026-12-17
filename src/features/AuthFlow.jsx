import { useState } from "react";
import { AUTH, ROLES } from "../data/config.js";
import { AuthIcon, Icon, ThemeToggle } from "../components/ui.jsx";

export default function AuthFlow({
  step,
  role,
  id,
  error,
  checking,
  theme,
  setTheme,
  onSelectRole,
  onChangeId,
  onBackToRoles,
  onUseDifferentId,
  onSignIn,
  onPasswordSignIn,
  allowedRoles = ROLES,
  onSendDoctorCode,
  onVerifyDoctorCode,
  onSubmitId,
  onSkipId,
  userEmail,
  onSignOut,
}) {
  const [passwordMode, setPasswordMode] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [doctorEmail, setDoctorEmail] = useState("");
  const [doctorCode, setDoctorCode] = useState("");
  const [doctorCodeSent, setDoctorCodeSent] = useState(false);
  const sendDoctorCode = async () => {
    if (await onSendDoctorCode(doctorEmail.trim())) setDoctorCodeSent(true);
  };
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
        {step === "id" && role && (
          <div className="solo"><div className="gate">
            <div className="gtop"><button className="btn signout-button" onClick={onSignOut}><Icon n="logout" s={17} />Sign out</button><div className="dots" aria-label="Step 2 of 2"><i className="on" /><i className="on" /></div></div>
            <span className="pill lg"><Icon n={role.icon} s={16} />{role.label} mode</span>
            <h2 className="serif">Complete your registration</h2>
            <p className="note">Signed in as {userEmail}. Your email is verified.</p>
            <form className="idf" onSubmit={onSubmitId}>
              <label className="field"><span className="lbl">{role.idLabel}</span><input className="in idin" autoFocus placeholder={role.hint} aria-label={role.idLabel} value={id} onChange={(event) => onChangeId(event.target.value)} /></label>
              {error && <p role="alert" className="st warn" style={{ margin: 0, justifySelf: "center" }}>{error}</p>}
              <button type="submit" className="btn wide" disabled={!id.trim() || checking}>{checking ? "Submitting…" : "Submit for manual verification"}</button>
            </form>
            <p className="note">Your registration will be reviewed manually. Entering an ID does not verify it.</p>
            <div className="skip-registration">
              <span className="skip-registration-divider">or</span>
              <button type="button" className="btn line wide" disabled={checking} onClick={onSkipId}>
                {checking ? "Please wait…" : "Skip for now"}
              </button>
              <p className="note">You can continue to a limited workspace and submit your registration details later. Patient records and clinical tools stay locked until approval.</p>
            </div>
          </div></div>
        )}
        {step === "auth" && role && (
          <div className="solo"><div className="gate">
            <div className="gtop"><button className="ghost" onClick={role.key === "doctor" ? onBackToRoles : onUseDifferentId}>Back</button><div className="dots" aria-label="Step 1 of 2"><i className="on" /><i /></div></div>
            <span className="pill lg"><Icon n="shield" s={16} />{role.key === "doctor" ? "Doctor registration" : "Partner account"}</span>
            <h2 className="serif">{role.key === "doctor" ? "Verify your email first" : "Sign in to your partner account"}</h2>
            {role.key === "doctor" && (
              <>
                <form className="auth-password" onSubmit={(event) => { event.preventDefault(); doctorCodeSent ? onVerifyDoctorCode(doctorEmail.trim(), doctorCode) : sendDoctorCode(); }}>
                  <label className="field"><span className="lbl">Email address</span><input className="in" type="email" autoComplete="email" required readOnly={doctorCodeSent} value={doctorEmail} onChange={(event) => setDoctorEmail(event.target.value)} /></label>
                  {doctorCodeSent && <label className="field"><span className="lbl">Email verification code</span><input className="in" inputMode="numeric" autoComplete="one-time-code" required value={doctorCode} onChange={(event) => setDoctorCode(event.target.value.replace(/\D/g, "").slice(0, 6))} /></label>}
                  <button className="btn wide" type="submit" disabled={checking || !doctorEmail.trim() || (doctorCodeSent && doctorCode.length !== 6)}>{checking ? "Please wait…" : doctorCodeSent ? "Verify email and continue" : "Email me a verification code"}</button>
                </form>
                {doctorCodeSent && <div><button type="button" className="lnk" disabled={checking} onClick={sendDoctorCode}>Resend code</button><button type="button" className="lnk" disabled={checking} onClick={() => { setDoctorCodeSent(false); setDoctorCode(""); }}>Change email</button></div>}
                <p className="note">We verify your email and create your account before asking for your MDCN registration number.</p>
              </>
            )}
            {passwordMode
              ? <form className="auth auth-password" onSubmit={(event) => { event.preventDefault(); onPasswordSignIn(email.trim(), password); }}>
                <label className="field"><span className="lbl">Account email</span><input className="in" type="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)} /></label>
                <label className="field"><span className="lbl">Password</span><input className="in" type="password" autoComplete="current-password" required value={password} onChange={(event) => setPassword(event.target.value)} /></label>
                <button className="btn wide" type="submit" disabled={checking || !email.trim() || !password}>{checking ? "Signing in…" : "Sign in with password"}</button>
              </form>
              : <div className="auth">{AUTH.map((provider) => (<button key={provider} disabled={checking} onClick={() => onSignIn(provider)}><AuthIcon provider={provider} />Continue with {provider}</button>))}</div>}
            <button type="button" className="lnk" onClick={() => setPasswordMode(!passwordMode)}>{passwordMode ? "Use another sign-in method" : "Sign in with email and password"}</button>
            {role.key !== "doctor" && <p className="note">Partner accounts are provisioned by a RoseHeal administrator.</p>}
            {error && <p role="alert" className="st warn">{error}</p>}
          </div></div>
        )}
      </div>
    </div>
  );
}
