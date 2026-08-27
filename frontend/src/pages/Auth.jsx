// src/pages/Auth.jsx
import { useState } from "react";
import { signUp, logIn } from "../firebase";
import Logo from "../components/Logo";
import "./Auth.css";

export default function Auth({ onSuccess, onBack }) {
  const [mode, setMode] = useState("login");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  const handleSubmit = async () => {
    setError("");
    if (!email.trim() || !password.trim()) { setError("Enter your email and password to continue."); return; }
    if (mode === "signup" && !name.trim()) { setError("Enter your name to create an account."); return; }
    setLoading(true);
    try {
      if (mode === "signup") {
        await signUp(email.trim(), password, name.trim());
      } else {
        await logIn(email.trim(), password);
      }
      onSuccess();
    } catch (e) {
      setError(friendlyError(e.code));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="auth-page">
      <div className="auth-shell">
        {/* ── Brand / motion panel ── */}
        <aside className="auth-visual">
          <div className="node-field" />
          <button className="auth-back" onClick={onBack}>
            <ArrowLeft /> Back
          </button>

          <div className="auth-visual-top">
            <div className="auth-logo">
              <Logo size={22} />
              <span>SignBridge</span>
            </div>
          </div>

          <div className="auth-visual-mid">
            <p className="auth-visual-eyebrow">Two channels, one seam</p>
            <h2 className="auth-visual-title">
              Every session is a live<br />translation, <em>both ways</em>
            </h2>
            <ul className="auth-visual-points">
              <li><span className="avp-dot avp-dot-signal" />Speech is heard, parsed, and signed back</li>
              <li><span className="avp-dot avp-dot-sign" />Sign is tracked, recognised, and spoken aloud</li>
              <li><span className="avp-dot avp-dot-mix" />One room, no one standing in between</li>
            </ul>
          </div>

          <LandmarkMark />
        </aside>

        {/* ── Form panel ── */}
        <section className="auth-card">
          <button className="auth-back auth-back-mobile" onClick={onBack}>
            <ArrowLeft /> Back
          </button>

          <div className="auth-tabs">
            <button className={`auth-tab ${mode === "login" ? "active" : ""}`} onClick={() => { setMode("login"); setError(""); }}>
              Sign in
            </button>
            <button className={`auth-tab ${mode === "signup" ? "active" : ""}`} onClick={() => { setMode("signup"); setError(""); }}>
              Create account
            </button>
          </div>

          <h1 className="auth-title">{mode === "login" ? "Welcome back" : "Create your account"}</h1>
          <p className="auth-sub">
            {mode === "login"
              ? "Sign in to start or join a meeting."
              : "It takes under a minute to get set up."}
          </p>

          {mode === "signup" && (
            <div className="auth-field">
              <label>Full name</label>
              <input
                type="text"
                value={name}
                onChange={e => { setName(e.target.value); setError(""); }}
                placeholder="Ahmad Moussawi"
                autoFocus
              />
            </div>
          )}

          <div className="auth-field">
            <label>Email</label>
            <input
              type="email"
              value={email}
              onChange={e => { setEmail(e.target.value); setError(""); }}
              placeholder="you@example.com"
              autoFocus={mode === "login"}
            />
          </div>

<div className="auth-field">
  <label>Password</label>
  <div className="auth-password-wrap">
    <input
      type="text"
      className={showPassword ? undefined : "masked"}
      value={password}
      onChange={e => { setPassword(e.target.value); setError(""); }}
      placeholder="At least 6 characters"
      onKeyDown={e => e.key === "Enter" && handleSubmit()}
      autoComplete="off"
      autoCorrect="off"
      autoCapitalize="none"
      spellCheck={false}
      name="sb-pass"
      aria-label="Password"
    />
    <button
      type="button"
      className="auth-password-toggle"
      onClick={() => setShowPassword(v => !v)}
      aria-label={showPassword ? "Hide password" : "Show password"}
      tabIndex={-1}
    >
      {showPassword ? <EyeOff /> : <Eye />}
    </button>
  </div>
</div>

          {error && <p className="auth-error">{error}</p>}

          <button className="auth-btn" onClick={handleSubmit} disabled={loading}>
            {loading ? <span className="spinner" /> : (mode === "login" ? "Sign in" : "Create account")}
          </button>

          <p className="auth-switch">
            {mode === "login"
              ? <>No account yet? <button onClick={() => { setMode("signup"); setError(""); }}>Create one</button></>
              : <>Already have an account? <button onClick={() => { setMode("login"); setError(""); }}>Sign in</button></>
            }
          </p>
        </section>
      </div>
    </div>
  );
}

function friendlyError(code) {
  const map = {
    "auth/email-already-in-use": "An account already exists with this email.",
    "auth/invalid-email": "Enter a valid email address.",
    "auth/weak-password": "Password must be at least 6 characters.",
    "auth/user-not-found": "No account found with this email.",
    "auth/wrong-password": "That password isn't right.",
    "auth/invalid-credential": "Email or password is incorrect.",
    "auth/too-many-requests": "Too many attempts. Try again in a few minutes.",
  };
  return map[code] || "Something went wrong. Try again.";
}

function ArrowLeft() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <line x1="19" y1="12" x2="5" y2="12" />
      <polyline points="12 19 5 12 12 5" />
    </svg>
  );
}

function Eye() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7-11-7-11-7z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

function EyeOff() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M17.94 17.94A10.94 10.94 0 0 1 12 20c-7 0-11-8-11-8a19.4 19.4 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a19.5 19.5 0 0 1-2.16 3.19" />
      <path d="M14.12 14.12a3 3 0 1 1-4.24-4.24" />
      <line x1="1" y1="1" x2="23" y2="23" />
    </svg>
  );
}

function LandmarkMark() {
  return (
    <svg className="auth-landmark" viewBox="0 0 220 220" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <circle cx="110" cy="46" r="17" stroke="var(--sign)" strokeOpacity="0.55" strokeWidth="1.4" />
      <line x1="110" y1="63" x2="110" y2="108" stroke="var(--sign)" strokeOpacity="0.35" strokeWidth="1.4" />
      <line x1="110" y1="80" x2="72" y2="70" stroke="var(--signal)" strokeOpacity="0.55" strokeWidth="1.4" />
      <line x1="72" y1="70" x2="52" y2="108" stroke="var(--signal)" strokeOpacity="0.55" strokeWidth="1.4" />
      <line x1="110" y1="80" x2="148" y2="70" stroke="var(--sign)" strokeOpacity="0.55" strokeWidth="1.4" />
      <line x1="148" y1="70" x2="168" y2="108" stroke="var(--sign)" strokeOpacity="0.55" strokeWidth="1.4" />
      <line x1="110" y1="108" x2="90" y2="170" stroke="var(--muted)" strokeOpacity="0.25" strokeWidth="1.4" />
      <line x1="110" y1="108" x2="130" y2="170" stroke="var(--muted)" strokeOpacity="0.25" strokeWidth="1.4" />
      {[
        [110, 46, "var(--sign)"], [110, 80, "var(--muted)"], [72, 70, "var(--signal)"], [52, 108, "var(--signal-bright)"],
        [148, 70, "var(--sign)"], [168, 108, "var(--sign-bright)"], [110, 108, "var(--muted)"],
        [90, 170, "var(--muted-dim)"], [130, 170, "var(--muted-dim)"],
      ].map(([cx, cy, c], i) => (
        <circle key={i} cx={cx} cy={cy} r={i === 3 || i === 5 ? 4.5 : 3} fill={c} fillOpacity="0.9" />
      ))}
    </svg>
  );
}