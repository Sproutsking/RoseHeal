import { useState } from "react";
import { NAVS, ROLES } from "../data/config.js";
import { Avatar, Field, Icon } from "./ui.jsx";

export function Shell({ role, sec, setSec, user, theme, setTheme, exit, badges, children }) {
  const items = NAVS[role]; const R = ROLES.find((r) => r.key === role); const [menu, setMenu] = useState(false);
  const title = sec === "profile" ? "Profile" : items.find((i) => i.k === sec)?.l;
  const badge = (k) => (badges[k] > 0 ? <em className="bd">{badges[k]}</em> : null);
  const labels = (i) => (<span className="t"><span className="full">{i.l}</span><span className="short">{i.m}</span></span>);
  const go = (k) => { setSec(k); setMenu(false); };
  return (
    <div className="app">
      {/* Tablet rail + phone bottom bar. Max five items, profile never in the nav. */}
      <aside className="side">
        <div className="brandwrap"><span className="mark" /><span className="brandname">CareLink</span></div>
        <nav className="nav" aria-label="Main">
          {items.map((i) => (<button key={i.k} className="nv" title={i.l} aria-current={sec === i.k ? "page" : undefined} onClick={() => go(i.k)}><span className="ib"><Icon n={i.i} /></span>{labels(i)}{badge(i.k)}</button>))}
        </nav>
      </aside>
      <div className="main">
        <header className="top">
          <div className="brandD"><span className="mark" />CareLink</div>
          <div className="ttl"><span className="mark" /><h1 className="serif">{title}</h1></div>
          {/* Laptop + desktop: navigation moves into the header as a centred pill bar. */}
          <nav className="tnav" aria-label="Main">
            {items.map((i) => (<button key={i.k} className="tn" aria-current={sec === i.k ? "page" : undefined} onClick={() => go(i.k)}><Icon n={i.i} s={18} />{labels(i)}{badge(i.k)}</button>))}
          </nav>
          <div className="tools">
            <button className="ic" onClick={() => setTheme(theme === "light" ? "dark" : "light")} aria-label="Switch theme"><Icon n={theme === "light" ? "moon" : "sun"} /></button>
            <div style={{ position: "relative" }}>
              <button className="me" onClick={() => setMenu(!menu)} aria-haspopup="menu" aria-expanded={menu}><Avatar name={user.name} cls="sm" /><span className="meT"><b>{user.name}</b><small>{R.label}</small></span></button>
              {menu && (<><div className="ov" onClick={() => setMenu(false)} />
                <div className="menu" role="menu">
                  <div className="mh"><Avatar name={user.name} cls="sm" /><div><b>{user.name}</b><small>{R.label} · {user.id}</small></div></div>
                  <button role="menuitem" onClick={() => go("profile")}><Icon n="user" s={18} />Profile</button>
                  <button role="menuitem" onClick={exit}><Icon n="swap" s={18} />Switch role</button>
                  <button role="menuitem" className="out" onClick={exit}><Icon n="logout" s={18} />Log out</button>
                </div></>)}
            </div>
          </div>
        </header>
        <main className="page">{!["home", "msgs", "verify"].includes(sec) && <h1 className="ptitle serif">{title}</h1>}{children}</main>
      </div>
    </div>
  );
}

export function Profile({ role, user, setUser, theme, setTheme }) {
  const extra = { doctor: ["Specialty", "Clinic address"], lab: ["Opening hours", "Home pickup area"], pharmacy: ["Opening hours", "Delivery area"] }[role];
  return (
    <div style={{ maxWidth: 560 }}>
      <div className="sw"><Avatar name={user.name} cls="lg" /><div><h2 className="serif" style={{ margin: 0, fontSize: 32 }}>{user.name}</h2><span className="st ok">Licence verified (demo)</span><div className="muted">{user.id} · signed in with {user.provider}</div></div></div>
      <Field label="Display name"><input className="in" value={user.name} onChange={(e) => setUser({ ...user, name: e.target.value })} /></Field>
      {extra.map((x) => (<Field key={x} label={x}><input className="in" value={user.x?.[x] || ""} onChange={(e) => setUser({ ...user, x: { ...user.x, [x]: e.target.value } })} /></Field>))}
      <span className="lbl">Appearance</span>
      <div className="seg"><button aria-pressed={theme === "light"} onClick={() => setTheme("light")}>Light</button><button aria-pressed={theme === "dark"} onClick={() => setTheme("dark")}>Dark</button></div>
    </div>
  );
}
