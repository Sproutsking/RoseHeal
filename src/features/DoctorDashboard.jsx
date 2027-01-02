import { useCallback, useEffect, useState } from "react";
import { naira } from "../data/config.js";
import { MetricArtwork, MiniBarChart } from "../components/ui.jsx";

const formatDate = (value) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Date unavailable" : date.toLocaleDateString([], {
    month: "short",
    day: "numeric",
  });
};

export default function DoctorDashboard({ client }) {
  const [summary, setSummary] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const loadSummary = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const { data, error: summaryError } = await client.rpc("doctor_dashboard_summary");
      if (summaryError) throw summaryError;
      setSummary(data);
    } catch (caught) {
      setError(caught.message || "Could not load your dashboard.");
    } finally {
      setLoading(false);
    }
  }, [client]);

  useEffect(() => {
    loadSummary();
  }, [loadSummary]);

  const casesTotal = Number(summary?.cases_total || 0);
  const completedCases = Number(summary?.completed_cases || 0);
  const completion = casesTotal ? Math.round(completedCases / casesTotal * 100) : 0;
  const recent = summary?.recent_earnings || [];
  const todayLab = Number(summary?.today_lab_referrals || 0);
  const todayPharmacy = Number(summary?.today_pharmacy_referrals || 0);
  const todayTotal = todayLab + todayPharmacy;
  const recentDays = summary?.recent_days || [];

  return (
    <section className="doctor-dashboard" aria-label="Doctor dashboard">
      <div className="dashboard-welcome">
        <div><span className="eyebrow">DOCTOR PERFORMANCE</span><h2 className="serif">Performance</h2></div>
        <button className="btn line" onClick={loadSummary} disabled={loading}>{loading ? "Refreshing…" : "Refresh dashboard"}</button>
      </div>
      {error && <p className="workspace-error" role="alert">{error}</p>}

      <div className="dashboard-metrics">
        <article className="home-metric-card"><MetricArtwork /><span>Patient profiles</span><b>{loading ? "0" : Number(summary?.patient_profiles || 0)}</b><small>Private records in your registry</small></article>
        <article className="home-metric-card"><MetricArtwork /><span>Cases</span><b>{loading ? "0" : casesTotal}</b><small>{Number(summary?.cases_this_month || 0)} opened this month</small></article>
        <article className="home-metric-card"><MetricArtwork /><span>Completed lab cases</span><b>{loading ? "0" : completedCases}</b><small>{Number(summary?.active_cases || 0)} still active</small></article>
        <article className="home-metric-card"><MetricArtwork /><span>Dispensed prescriptions</span><b>{loading ? "0" : Number(summary?.dispensed_prescriptions || 0)}</b><small>Completed pharmacy care</small></article>
      </div>

      <div className="dashboard-daily">
        <article className="home-metric-card"><MetricArtwork /><span>Today’s referrals</span><b>{loading ? "0" : todayTotal}</b><small>{todayLab} lab · {todayPharmacy} pharmacy</small></article>
        <article className="home-metric-card"><MetricArtwork /><span>Today’s earnings</span><b>{loading ? "0" : naira(Number(summary?.today_earnings_ngn || 0))}</b><small>Posted from daily settlement</small></article>
        <article className="home-metric-card"><MetricArtwork /><span>Lab referrals</span><b>{loading ? "0" : Number(summary?.lab_referrals_total || 0)}</b><small>All settled lab referrals</small></article>
        <article className="home-metric-card"><MetricArtwork /><span>Pharmacy referrals</span><b>{loading ? "0" : Number(summary?.pharmacy_referrals_total || 0)}</b><small>All settled pharmacy referrals</small></article>
      </div>

      <article className="dashboard-card referral-engagement">
        <div className="dashboard-card-heading"><div><span className="eyebrow">REFERRAL ENGAGEMENT</span><h3>Lab and pharmacy activity</h3></div><span>Last 14 days</span></div>
        <div className="engagement-grid">
          <div><span>Lab</span><b>{Number(summary?.lab_referrals_total || 0)}</b><small>{naira(Number(summary?.lab_earnings_ngn || 0))} earned</small></div>
          <div><span>Pharmacy</span><b>{Number(summary?.pharmacy_referrals_total || 0)}</b><small>{naira(Number(summary?.pharmacy_earnings_ngn || 0))} earned</small></div>
          <div><span>Combined</span><b>{Number(summary?.lab_referrals_total || 0) + Number(summary?.pharmacy_referrals_total || 0)}</b><small>{naira(Number(summary?.lab_earnings_ngn || 0) + Number(summary?.pharmacy_earnings_ngn || 0))} earned</small></div>
        </div>
        {recentDays.length > 0 ? <div className="referral-days">
          {recentDays.map((day) => (
            <div key={day.settlement_date}>
              <span>{new Date(`${day.settlement_date}T12:00:00`).toLocaleDateString([], { weekday: "short" })}</span>
              <div><i style={{ height: `${Math.max(8, Math.min(100, Number(day.lab_referrals) * 18))}px` }} /><i className="pharmacy" style={{ height: `${Math.max(8, Math.min(100, Number(day.pharmacy_referrals) * 18))}px` }} /></div>
              <small>{Number(day.lab_referrals) + Number(day.pharmacy_referrals)} referrals</small>
            </div>
          ))}
        </div> : <div className="referral-empty">No settled activity yet.</div>}
        {recentDays.length > 0 && <MiniBarChart label="Recent referral activity" compact items={recentDays.slice(0, 7).map((day) => ({
          label: new Date(`${day.settlement_date}T12:00:00`).toLocaleDateString([], { weekday: "short" }),
          value: Number(day.lab_referrals || 0) + Number(day.pharmacy_referrals || 0),
          color: "var(--v)",
        }))} />}
      </article>

      <div className="dashboard-grid">
        <article className="dashboard-card dashboard-progress">
          <div className="dashboard-card-heading"><div><span className="eyebrow">CASE PROGRESS</span><h3>Completion rate</h3></div><span>{completion}%</span></div>
          <div className="progress-ring" style={{ "--progress": `${completion * 3.6}deg` }}><div><b>{completion}%</b><span>completed</span></div></div>
          <p>{completedCases} of {casesTotal} cases have released lab results.</p>
        </article>

        <article className="dashboard-card earnings-card">
          <div className="dashboard-card-heading"><div><span className="eyebrow">TOTAL EARNINGS</span><h3>{loading ? "Loading…" : naira(Number(summary?.lab_earnings_ngn || 0) + Number(summary?.pharmacy_earnings_ngn || 0))}</h3></div><span className="earnings-badge">This month {naira(Number(summary?.earnings_this_month_ngn || 0))}</span></div>
          <div className="earning-row"><span><i className="lab" />Lab patient spending</span><b>{naira(Number(summary?.lab_earnings_ngn || 0))}</b><small>{summary?.lab_percentage || 5}% of {naira(Number(summary?.lab_spend_ngn || 0))}</small></div>
          <div className="earning-row"><span><i className="pharmacy" />Pharmacy patient spending</span><b>{naira(Number(summary?.pharmacy_earnings_ngn || 0))}</b><small>{summary?.pharmacy_percentage || 5}% of {naira(Number(summary?.pharmacy_spend_ngn || 0))}</small></div>
          <div className="wallet-link"><span>Available in wallet</span><b>{naira(Number(summary?.wallet_available_ngn || 0))}</b></div>
        </article>
      </div>

      <article className="dashboard-card earnings-records">
        <div className="dashboard-card-heading"><div><span className="eyebrow">EARNING RECORDS</span><h3>Latest patient spending</h3></div><span>{recent.length} records</span></div>
        {loading && <div className="empty">Loading earning records…</div>}
        {!loading && recent.length === 0 && <div className="empty">Earnings appear after a lab or pharmacy records patient spending.</div>}
        {!loading && recent.map((record, index) => (
          <div className="earning-record" key={`${record.created_at}-${index}`}>
            <span className={`earning-source ${record.source_type}`}>{record.source_type === "lab" ? "Lab" : "Pharmacy"}</span>
            <div><b>{naira(Number(record.earning_ngn))} earned</b><small>{record.percentage}% of {naira(Number(record.amount_ngn))} patient spend · {formatDate(record.created_at)}</small></div>
            <strong>+{naira(Number(record.earning_ngn))}</strong>
          </div>
        ))}
      </article>
    </section>
  );
}
