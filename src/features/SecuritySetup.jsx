import { useState } from "react";
import { ThemeToggle } from "../components/ui.jsx";
import { authReturnPathForRole, rememberAuthReturnPath } from "../lib/authRedirect.js";

const METHODS = [
  { id: "password", title: "Password", detail: "Set a strong password for your account." },
  { id: "authenticator", title: "Authenticator app (2FA)", detail: "Use an authenticator app and a one-time code." },
  { id: "both", title: "Password + authenticator", detail: "Use both for layered account security." },
];

export default function SecuritySetup({ client, user, role, onComplete, theme, setTheme }) {
  const [method, setMethod] = useState("both");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [emailCode, setEmailCode] = useState("");
  const [emailCodeSent, setEmailCodeSent] = useState(false);
  const [emailVerified, setEmailVerified] = useState(false);
  const [passwordReady, setPasswordReady] = useState(false);
  const [factor, setFactor] = useState(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const run = async (operation) => {
    setBusy(true);
    setError("");
    try {
      await operation();
    } catch (caught) {
      setError(caught.message || "Security setup failed. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    const { error: setupError } = await client.rpc("complete_security_setup", { p_method: method });
    if (setupError) throw setupError;
    await onComplete();
  };

  const startAuthenticator = () => run(async () => {
    const { data, error: enrollError } = await client.auth.mfa.enroll({
      factorType: "totp",
      friendlyName: "RoseHeal authenticator",
    });
    if (enrollError) throw enrollError;
    setFactor(data);
  });

  const sendEmailCode = () => run(async () => {
    if (!user.email) throw new Error("Your sign-in provider did not return an email address. Use another sign-in method.");
    const returnPath = authReturnPathForRole(role);
    rememberAuthReturnPath(returnPath);
    const { error: sendError } = await client.auth.signInWithOtp({
      email: user.email,
      options: { shouldCreateUser: false, emailRedirectTo: `${window.location.origin}${returnPath}` },
    });
    if (sendError) throw sendError;
    setEmailCodeSent(true);
  });

  const verifyEmailCode = () => run(async () => {
    const { data, error: verifyError } = await client.auth.verifyOtp({
      email: user.email,
      token: emailCode.trim(),
      type: "email",
    });
    if (verifyError) throw verifyError;
    if (data.user?.id !== user.id) throw new Error("The email code belongs to a different account. Sign in again.");
    setEmailVerified(true);
  });

  const verifyAuthenticator = () => run(async () => {
    const { data, error: challengeError } = await client.auth.mfa.challenge({ factorId: factor.id });
    if (challengeError) throw challengeError;
    const { error: verifyError } = await client.auth.mfa.verify({
      factorId: factor.id,
      challengeId: data.id,
      code: code.trim(),
    });
    if (verifyError) throw verifyError;
    if (method === "authenticator") {
      await save();
      return;
    }
    setFactor({ ...factor, verified: true });
  });

  const submit = (event) => {
    event.preventDefault();
    if (method === "password" || method === "both") {
      if (!emailCodeSent) {
        sendEmailCode();
        return;
      }
      if (!emailVerified) {
        verifyEmailCode();
        return;
      }
      if (!passwordReady) {
        run(async () => {
          if (password.length < 12) throw new Error("Use at least 12 characters for your password.");
          if (password !== confirm) throw new Error("The passwords don’t match.");
          const { error: passwordError } = await client.auth.updateUser({ password });
          if (passwordError) throw passwordError;
          setPasswordReady(true);
          if (method === "password") await save();
        });
        return;
      }
    }
    if (method === "authenticator" || method === "both") {
      if (!factor) {
        startAuthenticator();
        return;
      }
      if (!factor.verified) {
        verifyAuthenticator();
        return;
      }
    }
    run(save);
  };

  return (
    <div className="entry"><div className="wrap"><header className="bar"><div className="brand"><span className="mark" />RoseHeal</div><ThemeToggle theme={theme} setTheme={setTheme} /></header>
    <div className="solo"><form className="gate security-setup" onSubmit={submit} noValidate>
      <span className="pill ok lg">Secure your account</span>
      <h2 className="serif">Choose your security access</h2>
      <p className="note">Complete this required step before your account can be reviewed.</p>
      <div className="security-options" role="radiogroup" aria-label="Security access method">
        {METHODS.map((item) => (
          <label className="security-option" key={item.id} aria-checked={method === item.id} role="radio">
            <input type="radio" name="security-method" value={item.id} checked={method === item.id} disabled={emailCodeSent || Boolean(factor)} onChange={() => { setMethod(item.id); setError(""); }} />
            <span><b>{item.title}</b><small>{item.detail}</small></span>
          </label>
        ))}
      </div>
      {(method === "password" || method === "both") && (
        <div className="security-fields">
          <label className="field"><span className="lbl">Password</span><input className="in" type="password" autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} minLength={12} /></label>
          <label className="field"><span className="lbl">Confirm password</span><input className="in" type="password" autoComplete="new-password" value={confirm} onChange={(event) => setConfirm(event.target.value)} minLength={12} /></label>
          <p className="note">At least 12 characters. We’ll confirm your email with a one-time code before setting the password.</p>
          {emailCodeSent && !emailVerified && <label className="field"><span className="lbl">Email one-time code</span><input className="in" inputMode="numeric" autoComplete="one-time-code" maxLength={10} value={emailCode} onChange={(event) => setEmailCode(event.target.value.replace(/\D/g, "").slice(0, 10))} /></label>}
          {emailVerified && <span className="st ok">Email confirmed</span>}
          {passwordReady && <span className="st ok">Password set</span>}
        </div>
      )}
      {(method === "authenticator" || method === "both") && (
        <div className="security-fields">
          {!factor && <p className="note">You’ll scan a QR code with an authenticator app, then verify its six-digit code.</p>}
          {factor && !factor.verified && <><img className="totp-qr" src={factor.totp.qr_code.startsWith("data:") ? factor.totp.qr_code : `data:image/svg+xml,${encodeURIComponent(factor.totp.qr_code)}`} alt="Scan this QR code with your authenticator app" /><p className="note">Can’t scan? Enter this setup key in your authenticator app: <code>{factor.totp.secret}</code></p><label className="field"><span className="lbl">Authenticator code</span><input className="in" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))} /></label></>}
          {factor?.verified && <span className="st ok">Authenticator verified</span>}
        </div>
      )}
      {error && <p role="alert" className="st warn">{error}</p>}
      <button className="btn wide" type="submit" disabled={busy || ((method === "authenticator" || method === "both") && factor && !factor.verified && code.length !== 6) || ((method === "password" || method === "both") && emailCodeSent && !emailVerified && emailCode.length < 6)}>
        {busy ? "Securing account…" : (method === "password" || method === "both") && !emailCodeSent ? "Email me a verification code" : (method === "password" || method === "both") && !emailVerified ? "Verify email code" : (method === "password" || method === "both") && !passwordReady ? "Set password" : (method === "authenticator" || method === "both") && !factor ? "Set up authenticator" : (method === "authenticator" || method === "both") && !factor.verified ? "Verify authenticator" : "Save security settings"}
      </button>
    </form></div></div></div>
  );
}
