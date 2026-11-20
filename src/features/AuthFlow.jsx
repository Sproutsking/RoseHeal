import { AUTH, ROLES } from "../data/config.js";
import { AuthIcon, Icon } from "../components/ui.jsx";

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
  onCheckId,
  onBackToRoles,
  onUseDifferentId,
  onSignIn,
}) {
  const toggle = <button className="ic" onClick={() => setTheme(theme === "light" ? "dark" : "light")} aria-label="Switch theme"><Icon n={theme === "light" ? "moon" : "sun"} /></button>;

  return (
    <div className="entry">
      <div className="wrap">
        <header className="bar"><div className="brand"><span className="mark" />CareLink</div>{toggle}</header>
        {step === "role" && (
          <>
            <div className="hero"><p>Doctors, labs and pharmacies on one thread.</p></div>
            <div className="roles">
              {ROLES.map((item) => (
                <button key={item.key} className="role" onClick={() => onSelectRole(item)}>
                  <span className="ibx"><Icon n={item.icon} s={26} /></span>
                  <div><b>{item.label}</b><span>{item.line}</span></div>
                </button>
              ))}
            </div>
          </>
        )}
        {step === "id" && role && (
          <div className="solo"><div className="gate">
            <div className="gtop"><button className="ghost" onClick={onBackToRoles}>Back</button><div className="dots" aria-label="Step 2 of 3"><i className="on" /><i className="on" /><i /></div></div>
            <span className="pill lg"><Icon n={role.icon} s={16} />{role.label} mode</span>
            <h2 className="serif">Enter your {role.idLabel}</h2>
            <div className="idf" onKeyDown={(event) => { if (event.key === "Enter" && event.target.tagName === "INPUT") onCheckId(event); }}>
              <input className="in idin" autoFocus placeholder={role.hint} aria-label={role.idLabel} value={id} onChange={(event) => onChangeId(event.target.value)} />
              {error && <p role="alert" className="st warn" style={{ margin: 0, justifySelf: "center" }}>{error}</p>}
              <button onClick={onCheckId} className="btn wide" disabled={!id.trim() || checking}>{checking ? "Checking licence…" : "Continue"}</button>
            </div>
            <p className="note">Demo: any 4+ characters work.</p>
          </div></div>
        )}
        {step === "auth" && role && (
          <div className="solo"><div className="gate">
            <div className="gtop"><button className="ghost" onClick={onUseDifferentId}>Back</button><div className="dots" aria-label="Step 3 of 3"><i className="on" /><i className="on" /><i className="on" /></div></div>
            <span className="pill ok lg"><Icon n="shield" s={16} />ID verified · {id.trim().toUpperCase()}</span>
            <h2 className="serif">Sign in</h2>
            <div className="auth">{AUTH.map((provider) => (<button key={provider} onClick={() => onSignIn(provider)}><AuthIcon provider={provider} />Continue with {provider}</button>))}</div>
            <button className="lnk" onClick={onUseDifferentId}>Use a different ID</button>
          </div></div>
        )}
      </div>
    </div>
  );
}
