import { ThemeToggle } from "../components/ui.jsx";

export default function PublicLanding({ theme, setTheme }) {
  return (
    <div className="cl public-site" data-theme={theme}>
      <div className="entry public-landing">
        <div className="wrap">
          <header className="bar"><div className="brand"><span className="mark" />RoseHeal</div><ThemeToggle theme={theme} setTheme={setTheme} /></header>
          <main>
            <section className="public-hero">
              <div className="public-hero-copy">
                <span className="pill lg">Connected care, made clearer</span>
                <h1 className="serif">Better coordination for every step of care.</h1>
                <p>RoseHeal brings doctors, diagnostic laboratories, and pharmacies into one secure care pathway.</p>
                <a className="btn public-cta" href="/doctors">Are you a doctor? Join RoseHeal <span aria-hidden="true">→</span></a>
                <span className="public-hero-note">For invited healthcare professionals. Doctor registration is reviewed before access is approved.</span>
              </div>
              <figure className="public-photo public-hero-photo">
                <img src="/asset/doctor-consultation.jpg" alt="Doctor consulting a patient while using a computer" width="960" height="640" fetchPriority="high" />
              </figure>
            </section>
            <section className="public-section public-problem">
              <div className="public-problem-copy">
                <span className="eyebrow">THE CHALLENGE</span>
                <h2 className="serif">Care works best when the handoffs do.</h2>
                <p>Important steps can become harder to follow when requests, results, prescriptions, and conversations are scattered. RoseHeal is designed to make those care-team handoffs easier to coordinate.</p>
              </div>
              <figure className="public-photo public-challenge-photo">
                <img src="/asset/doctor-examining.jpg" alt="A doctor examining a patient as two colleagues look on" width="960" height="626" loading="lazy" />
              </figure>
            </section>
            <section className="public-section">
              <div className="public-section-heading"><span className="eyebrow">A CONNECTED WORKFLOW</span><h2 className="serif">One pathway, with the right people at each step.</h2></div>
              <div className="public-feature-grid">
                <article>
                  <figure className="public-photo public-feature-photo">
                    <img src="/asset/laboratory-scientist.jpg" alt="Medical laboratory scientist working at a laboratory bench" width="640" height="425" loading="lazy" />
                  </figure>
                  <span className="public-step">01</span><h3 className="serif">Coordinate testing</h3><p>Doctors can send diagnostic requests to the participating laboratory and follow progress.</p>
                </article>
                <article>
                  <figure className="public-photo public-feature-photo public-feature-photo-secure">
                    <img src="/asset/clinician-using-phone.png" alt="Healthcare professional in a white coat using a smartphone" width="960" height="640" loading="lazy" />
                  </figure>
                  <span className="public-step">02</span><h3 className="serif">Share results securely</h3><p>Results are shared with the care team through role-based workspaces.</p>
                </article>
                <article>
                  <figure className="public-photo public-feature-photo">
                    <img src="/asset/pharmacy.jpg" alt="Pharmacist using an automated pill counter to fill prescriptions" width="960" height="640" loading="lazy" />
                  </figure>
                  <span className="public-step">03</span><h3 className="serif">Continue treatment</h3><p>Prescriptions and care-team conversations stay connected to the workflow.</p>
                </article>
              </div>
            </section>
            <section className="public-about">
              <div><span className="eyebrow">SO, WHAT IS ROSEHEAL?</span><h2 className="serif">Your virtual hospital for connected care.</h2></div>
              <p>Think of a doctor requesting a test, a lab sharing the result, and the care team coordinating what comes next. RoseHeal brings doctors, diagnostic laboratories, and pharmacies into one secure, role-based workspace—keeping requests, results, prescriptions, and conversations connected. Less back-and-forth. Clearer handoffs. A more connected way to coordinate care.</p>
            </section>
            <section className="public-bottom-cta">
              <h2 className="serif">Join the RoseHeal care network.</h2>
              <a className="btn public-cta" href="/doctors">Are you a doctor? Join us <span aria-hidden="true">→</span></a>
            </section>
          </main>
          <footer className="public-footer"><span className="brand"><span className="mark" />RoseHeal</span><small>Connected care, with purpose.</small></footer>
        </div>
      </div>
    </div>
  );
}
