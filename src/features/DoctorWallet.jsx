import { useCallback, useEffect, useState } from "react";
import { naira } from "../data/config.js";
import { canWithdrawWithMcdn, maxWithdrawableBalance } from "../lib/doctorWallet.js";

const MIN_WITHDRAWAL = 100;

const transactionLabel = (kind) => ({
  earning: "Patient spend earning",
  withdrawal_hold: "Withdrawal pending",
  withdrawal: "Withdrawal",
  withdrawal_reversal: "Withdrawal refunded",
}[kind] || "Wallet activity");

const formatDate = (value) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Date unavailable" : date.toLocaleDateString([], {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
};

export default function DoctorWallet({ client, verificationStatus }) {
  const [summary, setSummary] = useState(null);
  const [banks, setBanks] = useState([]);
  const [amount, setAmount] = useState("");
  const [bankCode, setBankCode] = useState("");
  const [accountNumber, setAccountNumber] = useState("");
  const [mcdnNumber, setMcdnNumber] = useState("");
  const [idempotencyKey, setIdempotencyKey] = useState(() => {
    try {
      return sessionStorage.getItem("carelink.paystack.idempotency") || crypto.randomUUID();
    } catch {
      return crypto.randomUUID();
    }
  });
  const [otp, setOtp] = useState("");
  const [otpRequired, setOtpRequired] = useState(false);
  const [loading, setLoading] = useState(true);
  const [withdrawing, setWithdrawing] = useState(false);
  const [submittingMcdn, setSubmittingMcdn] = useState(false);
  const [error, setError] = useState("");
  const [bankError, setBankError] = useState("");
  const [notice, setNotice] = useState("");

  const loadSummary = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const { data, error: summaryError } = await client.rpc("doctor_wallet_summary");
      if (summaryError) throw summaryError;
      setSummary(data);
    } catch (caught) {
      setError(caught.message || "Could not load your wallet.");
    } finally {
      setLoading(false);
    }
  }, [client]);

  useEffect(() => {
    loadSummary();
  }, [loadSummary, verificationStatus]);

  useEffect(() => {
    sessionStorage.setItem("carelink.paystack.idempotency", idempotencyKey);
  }, [idempotencyKey]);

  useEffect(() => {
    if (!summary || summary.can_withdraw === false) return undefined;
    let active = true;
    client.functions.invoke("paystack-withdrawal", { body: { action: "banks" } })
      .then(({ data, error }) => {
        if (error) throw error;
        if (active) setBanks(data?.banks || []);
      })
      .catch((caught) => {
        if (active) setBankError(caught.message || "The bank list could not be loaded.");
      });
    return () => { active = false; };
  }, [client, summary?.can_withdraw]);

  const submitMcdn = async (event) => {
    event.preventDefault();
    const licenseNumber = mcdnNumber.trim().toUpperCase();
    if (!licenseNumber || licenseNumber.length > 100) {
      setError("Enter a valid MDCN number.");
      return;
    }
    setSubmittingMcdn(true);
    setError("");
    setNotice("");
    try {
      const { error: registrationError } = await client.rpc("register_doctor", {
        p_license_number: licenseNumber,
        p_referral_code: null,
      });
      if (registrationError) throw registrationError;
      setMcdnNumber("");
      setNotice("MDCN submitted.");
      await loadSummary();
    } catch (caught) {
      setError(caught.message || "MDCN could not be submitted.");
    } finally {
      setSubmittingMcdn(false);
    }
  };

  const withdraw = async (event) => {
    event.preventDefault();
    if (!canWithdrawWithMcdn(summary?.withdrawal_requires_verified_mcdn, summary?.doctor_mcdn_verified)) {
      setError("Admin approval of your MDCN registration is required to withdraw.");
      return;
    }
    const amountNgN = Number(amount);
    if (!Number.isInteger(amountNgN) || amountNgN < MIN_WITHDRAWAL) {
      setError(`Enter a whole-naira amount of at least ${naira(MIN_WITHDRAWAL)}.`);
      return;
    }
    if (!bankCode || !/^\d{10}$/.test(accountNumber)) {
      setError("Select a bank and enter a valid 10-digit account number.");
      return;
    }
    if (amountNgN > Number(summary?.max_withdrawable_ngn || 0)) {
      setError("The withdrawal amount exceeds your withdrawable balance after the $1 standby reserve.");
      return;
    }
    setWithdrawing(true);
    setError("");
    setNotice("");
    try {
      const { data, error: withdrawalError } = await client.functions.invoke("paystack-withdrawal", {
        body: {
          action: "withdraw",
          amount_ngn: amountNgN,
          bank_code: bankCode,
          account_number: accountNumber,
          idempotency_key: idempotencyKey,
        },
      });
      if (withdrawalError) throw withdrawalError;
      if (data?.error) throw new Error(data.error);
      if (data?.status === "otp_required") {
        setOtpRequired(true);
        setNotice("Paystack requires a transfer OTP. Enter the 6-digit OTP sent to the Paystack account owner.");
        await loadSummary();
        return;
      }
      setNotice(data?.status === "completed"
        ? `Withdrawal completed to ${data.account_name}.`
        : `Withdrawal initiated to ${data?.account_name || "your bank account"}. Paystack is processing it.`);
      setOtpRequired(false);
      setAmount("");
      setAccountNumber("");
      setIdempotencyKey(crypto.randomUUID());
      await loadSummary();
    } catch (caught) {
      setError(caught.message || "The withdrawal could not be initiated.");
    } finally {
      setWithdrawing(false);
    }
  };

  const finalize = async () => {
    if (!/^\d{6}$/.test(otp)) {
      setError("Enter the 6-digit Paystack transfer OTP.");
      return;
    }
    setWithdrawing(true);
    setError("");
    setNotice("");
    try {
      const { data, error: finalizeError } = await client.functions.invoke("paystack-withdrawal", {
        body: {
          action: "finalize",
          idempotency_key: idempotencyKey,
          otp,
        },
      });
      if (finalizeError) throw finalizeError;
      if (data?.error) throw new Error(data.error);
      setOtp("");
      setOtpRequired(false);
      setNotice(data?.status === "completed"
        ? "Withdrawal completed."
        : "Paystack is processing the withdrawal.");
      setAmount("");
      setAccountNumber("");
      setIdempotencyKey(crypto.randomUUID());
      await loadSummary();
    } catch (caught) {
      setError(caught.message || "The Paystack OTP could not be completed.");
    } finally {
      setWithdrawing(false);
    }
  };

  const available = Number(summary?.available_ngn || 0);
  const pending = Number(summary?.pending_ngn || 0);
  const reserveUsd = Number(summary?.minimum_reserve_usd || 1);
  const reserveNgn = Number(summary?.minimum_reserve_ngn || 0);
  const maxWithdrawable = maxWithdrawableBalance(available, reserveNgn);
  const fxRate = Number(summary?.usd_ngn_rate || 0);
  const labPercentage = Number(summary?.lab_percentage || 5);
  const pharmacyPercentage = Number(summary?.pharmacy_percentage || 5);
  const withdrawalRequiresMcdn = summary?.withdrawal_requires_verified_mcdn === true;
  const doctorMcdnVerified = summary?.doctor_mcdn_verified === true;
  const doctorMcdnSubmitted = summary?.doctor_mcdn_submitted === true;
  const canWithdraw = canWithdrawWithMcdn(withdrawalRequiresMcdn, doctorMcdnVerified);
  const transactions = summary?.transactions || [];

  return (
    <section className="doctor-wallet" aria-label="Doctor wallet">
      <div className="wallet-hero">
        <div>
          <span className="pill"><span className="live-dot" />Wallet</span>
          <h2 className="serif">Available funds</h2>
        </div>
        <div className="wallet-balance">
          <span>Balance</span>
          <b>{loading ? "Loading…" : naira(available)}</b>
          <small>{pending > 0 ? `${naira(pending)} pending` : "No pending withdrawal"}</small>
        </div>
      </div>
      <div className="wallet-summary-grid">
        <article><span>Withdrawable now</span><b>{naira(maxWithdrawable)}</b><small>After standby reserve</small></article>
        <article><span>Standby reserve</span><b>${reserveUsd} ≈ {naira(reserveNgn)}</b><small>{naira(fxRate)} / $1</small></article>
        <article><span>Lab earnings</span><b>{labPercentage}%</b><small>From patient spending</small></article>
        <article><span>Pharmacy earnings</span><b>{pharmacyPercentage}%</b><small>From patient spending</small></article>
      </div>

      {error && <p className="workspace-error" role="alert">{error}</p>}
      {bankError && <p className="workspace-error" role="alert">{bankError}</p>}
      {notice && <p className="doctor-notice" role="status">{notice}</p>}

      <div className="wallet-layout">
        <form className="wallet-card wallet-withdraw" onSubmit={withdraw}>
          <div className="wallet-card-heading"><span className="wallet-icon">₦</span><div><span className="eyebrow">PAYSTACK WITHDRAWAL</span><h3>Withdraw funds</h3></div></div>
          <div className="wallet-reserve"><span>Maximum available now</span><b>{naira(maxWithdrawable)}</b></div>
          {withdrawalRequiresMcdn && !doctorMcdnVerified && <div className="wallet-mcdn-gate">
            {doctorMcdnSubmitted
              ? <span role="status">MDCN approval pending</span>
              : <>
                <span>MDCN approval required</span>
                <div className="wallet-mcdn-form">
                  <label className="field"><span className="lbl">MDCN number</span><input className="in" autoComplete="off" value={mcdnNumber} onChange={(event) => setMcdnNumber(event.target.value)} /></label>
                  <button className="btn" type="button" disabled={submittingMcdn || !mcdnNumber.trim()} onClick={submitMcdn}>{submittingMcdn ? "Submitting…" : "Submit MDCN"}</button>
                </div>
              </>}
          </div>}
          <label className="field"><span className="lbl">Amount (₦)</span><input className="in" type="number" min={MIN_WITHDRAWAL} step="1" inputMode="numeric" value={amount} onChange={(event) => setAmount(event.target.value)} required /></label>
          <label className="field"><span className="lbl">Bank</span>
            <select className="in" value={bankCode} onChange={(event) => setBankCode(event.target.value)} required>
              <option value="">Select bank</option>
              {banks.map((bank) => <option key={bank.code} value={bank.code}>{bank.name}</option>)}
            </select>
          </label>
          <label className="field"><span className="lbl">Account number</span><input className="in" inputMode="numeric" autoComplete="off" maxLength={10} value={accountNumber} onChange={(event) => setAccountNumber(event.target.value.replace(/\D/g, "").slice(0, 10))} required /></label>
          <button className="btn wide" type="submit" disabled={withdrawing || loading || !canWithdraw || maxWithdrawable < MIN_WITHDRAWAL}>{withdrawing ? "Starting Paystack transfer…" : `Withdraw ${amount ? naira(Number(amount)) : "funds"}`}</button>
          {otpRequired && <div className="wallet-otp"><label className="field"><span className="lbl">Paystack transfer OTP</span><input className="in" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={otp} onChange={(event) => setOtp(event.target.value.replace(/\D/g, "").slice(0, 6))} /></label><button className="btn wide" type="button" disabled={withdrawing || otp.length !== 6} onClick={finalize}>{withdrawing ? "Finalizing…" : "Complete transfer"}</button></div>}
          <small className="wallet-security">Protected by Paystack. Transfers are recorded in your wallet ledger.</small>
        </form>

        <div className="wallet-card wallet-activity">
          <div className="wallet-card-heading"><span className="wallet-icon">↗</span><div><span className="eyebrow">WALLET ACTIVITY</span><h3>Recent transactions</h3></div></div>
          {loading && <div className="empty">Loading wallet activity…</div>}
          {!loading && transactions.length === 0 && <div className="empty">Your earnings and withdrawals will appear here.</div>}
          {!loading && transactions.map((transaction, index) => (
            <article className="wallet-transaction" key={`${transaction.created_at}-${index}`}>
              <span className={`wallet-transaction-icon ${transaction.amount_ngn < 0 ? "out" : ""}`}>{transaction.amount_ngn < 0 ? "↗" : "↙"}</span>
              <div><b>{transactionLabel(transaction.kind)}</b><small>{transaction.description} · {formatDate(transaction.created_at)}</small></div>
              <strong className={transaction.amount_ngn < 0 ? "out" : ""}>{transaction.amount_ngn < 0 ? "−" : "+"}{naira(Math.abs(Number(transaction.amount_ngn)))}</strong>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}
