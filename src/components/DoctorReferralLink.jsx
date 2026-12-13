import { useEffect, useState } from "react";
import { Icon } from "./ui.jsx";

export default function DoctorReferralLink({ client }) {
  const [referralUrl, setReferralUrl] = useState("");
  const [status, setStatus] = useState("Loading your referral link…");

  useEffect(() => {
    let active = true;
    client.rpc("get_my_doctor_referral_code").then(({ data, error }) => {
      if (!active) return;
      if (error) {
        setStatus(error.message || "Your doctor referral link could not be loaded.");
        return;
      }
      if (typeof data !== "string" || !data) {
        setStatus("Your doctor referral link could not be loaded.");
        return;
      }
      setReferralUrl(`${window.location.origin}/doctors?ref=${encodeURIComponent(data)}`);
      setStatus("");
    }).catch((error) => {
      if (active) setStatus(error.message || "Your doctor referral link could not be loaded.");
    });
    return () => { active = false; };
  }, [client]);

  const copyLink = async () => {
    if (!referralUrl) return;
    try {
      await navigator.clipboard.writeText(referralUrl);
      setStatus("Referral link copied.");
    } catch (error) {
      setStatus(error.message || "Could not copy the link. Select and copy it below.");
    }
  };

  return (
    <div className="doctor-referral-link">
      <button role="menuitem" type="button" disabled={!referralUrl} onClick={copyLink}>
        <Icon n="send" s={18} />
        <span>Invite a doctor</span>
      </button>
      {referralUrl && <input
        className="in"
        aria-label="Your doctor referral link"
        readOnly
        value={referralUrl}
        onFocus={(event) => event.currentTarget.select()}
      />}
      {status && <small role="status">{status}</small>}
      <small>Applicants still require email verification and Admin approval.</small>
    </div>
  );
}
