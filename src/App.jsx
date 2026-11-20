import { useEffect, useReducer, useState } from "react";
import { ROLES } from "./data/config.js";
import { reducer, seed } from "./data/demo.js";
import { Profile, Shell } from "./components/Shell.jsx";
import AuthFlow from "./features/AuthFlow.jsx";
import Doctor from "./features/Doctor.jsx";
import Lab from "./features/Lab.jsx";
import Pharmacy from "./features/Pharmacy.jsx";

const SCREENS = { doctor: Doctor, lab: Lab, pharmacy: Pharmacy };

export default function App() {
  const [theme, setTheme] = useState("light"); const [role, setRole] = useState(null); const [step, setStep] = useState("role");
  useEffect(() => { document.querySelector('meta[name="theme-color"]')?.setAttribute("content", theme === "dark" ? "#000000" : "#f5f5fb"); }, [theme]);
  const [user, setUser] = useState(null); const [id, setId] = useState(""); const [chk, setChk] = useState(false); const [err, setErr] = useState("");
  const [sec, setSec] = useState("home"); const [badges, setBadges] = useState({});
  const [s, dispatch] = useReducer(reducer, null, seed);
  const R = ROLES.find((r) => r.key === role);
  const exit = () => { setUser(null); setRole(null); setStep("role"); setId(""); setErr(""); setChk(false); setSec("home"); setBadges({}); };
  /* Demo checks. Replace with a server-side licence lookup and real OAuth
     (Google / Apple / Microsoft) before going live. */
  const checkId = (e) => { e.preventDefault(); if (id.trim().length < 4) return setErr("That ID looks too short. Check it and try again."); setErr(""); setChk(true); setTimeout(() => { setChk(false); setStep("auth"); }, 900); };
  const signIn = (provider) => { setUser({ id: id.trim().toUpperCase(), provider, name: R.name, x: {} }); setSec("home"); };
  const Screen = role && user ? SCREENS[role] : null;
  return (
    <div className="cl" data-theme={theme}>
      {Screen ? (
        <Shell role={role} sec={sec} setSec={setSec} user={user} theme={theme} setTheme={setTheme} exit={exit} badges={badges}>
          {sec === "profile" ? <Profile role={role} user={user} setUser={setUser} theme={theme} setTheme={setTheme} /> : <Screen sec={sec} s={s} dispatch={dispatch} user={user} setSec={setSec} setBadges={setBadges} />}
        </Shell>
      ) : (
        <AuthFlow
          step={step}
          role={R}
          id={id}
          error={err}
          checking={chk}
          theme={theme}
          setTheme={setTheme}
          onSelectRole={(item) => { setRole(item.key); setStep("id"); }}
          onChangeId={(value) => { setId(value); setErr(""); }}
          onCheckId={checkId}
          onBackToRoles={() => { setRole(null); setStep("role"); setId(""); setErr(""); }}
          onUseDifferentId={() => setStep("id")}
          onSignIn={signIn}
        />
      )}
    </div>
  );
}
