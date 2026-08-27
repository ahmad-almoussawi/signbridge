// src/pages/Dashboard.jsx
import { useState, useMemo } from "react";
import { logOut } from "../firebase";
import Logo from "../components/Logo";
import "./Dashboard.css";
import { API_BASE as API } from "../config";

export default function Dashboard({
  authUser,
  profile,
  nameReady,        // from useAuth — false until a real name is known
  onEnterRoom,
  onBack,
  activeSession,
  onRejoin,
}) {
  const [joinCode, setJoinCode]   = useState("");
  const [joinError, setJoinError] = useState("");
  const [creating, setCreating]   = useState(false);
  const [joining, setJoining]     = useState(false);

  const resolvedName = profile?.name || authUser?.displayName || "";

  const user = useMemo(() => ({
    name:     resolvedName || "User",
    isDeaf:   false,
    clientId: authUser?.uid,
  }), [resolvedName, authUser?.uid]);

  // Fall back to a local check in case the prop isn't wired up yet.
  const canEnterRoom = (nameReady ?? !!resolvedName) && !!authUser?.uid;

  const displayName  = resolvedName || "…";
  const displayInitial = resolvedName ? resolvedName[0].toUpperCase() : "·";
  const firstName    = resolvedName ? resolvedName.split(" ")[0] : "there";

  const handleCreate = async () => {
    // Entering a room snapshots `user` into App state for the whole session,
    // so a placeholder name here would be frozen into the meeting sidebar.
    if (activeSession || !canEnterRoom) return;
    setCreating(true);
    try {
      const res = await fetch(`${API}/rooms/create?host_id=${authUser.uid}`, { method: "POST" });
      const data = await res.json();
      onEnterRoom({ ...user, role: "host" }, data.room_id);
    } catch {
      setCreating(false);
    }
  };

  const handleJoin = async () => {
    if (activeSession || !canEnterRoom) return;
    const code = joinCode.trim().toUpperCase();
    if (!code) { setJoinError("Enter a room code to continue."); return; }
    setJoining(true);
    setJoinError("");
    try {
      const res = await fetch(`${API}/rooms/${code}`);
      const data = await res.json();
      if (!data.exists) {
        setJoinError("No room found with that code. Check it and try again.");
        setJoining(false);
        return;
      }
      onEnterRoom({ ...user, role: "guest" }, code);
    } catch {
      setJoinError("Couldn't reach the server. Check your connection.");
      setJoining(false);
    }
  };

  const handleLogout = async () => {
    await logOut();
    onBack();
  };

  const inSession = !!activeSession;

  return (
    <div className="dash-page">
      <nav className="dash-nav">
        <div className="dash-logo">
          <Logo size={20} />
          <span>SignBridge</span>
        </div>
        <div className="dash-nav-right">
          <div className="dash-user-pill">
            <span className="dash-avatar">{displayInitial}</span>
            <span className="dash-user-name">{displayName}</span>
          </div>
          <button className="dash-logout" onClick={handleLogout}>Sign out</button>
        </div>
      </nav>

      <main className="dash-main">
        <div className="dash-hero">
          <h1>Good to see you, <span className="dash-name-accent">{firstName}</span></h1>
          <p>Start a new meeting or join one with a room code.</p>
        </div>

        {inSession && (
          <div className="dash-active-banner">
            <div className="dab-left">
              <span className="dab-dot" />
              <div>
                <p className="dab-title">You're in a meeting</p>
                <p className="dab-sub">
                  Room <strong>{activeSession.roomId}</strong> &middot; {activeSession.user.role === "host" ? "Host" : "Guest"}
                </p>
              </div>
            </div>
            <button className="dab-rejoin" onClick={onRejoin}>Return to meeting</button>
          </div>
        )}

        <div className={`dash-cards ${inSession ? "dash-cards-disabled" : ""}`}>
          <div className={`dash-card ${inSession ? "card-locked" : ""}`}>
            <div className="dash-card-icon"><IconVideo /></div>
            <h2>New meeting</h2>
            <p>
              {inSession
                ? "Leave your current meeting before starting a new one."
                : !canEnterRoom
                  ? "Setting up your account — this takes a moment."
                  : "Start an instant meeting and invite others with a room code."}
            </p>
            <button
              className="dash-btn-primary"
              onClick={handleCreate}
              disabled={creating || inSession || !canEnterRoom}
            >
              {creating
                ? <><span className="spinner-sm" /> Creating</>
                : !canEnterRoom
                  ? <><span className="spinner-sm" /> Loading profile</>
                  : "Start meeting"}
            </button>
          </div>

          <div className={`dash-card ${inSession ? "card-locked" : ""}`}>
            <div className="dash-card-icon"><IconLink /></div>
            <h2>Join a meeting</h2>
            <p>
              {inSession
                ? "Leave your current meeting before joining another."
                : !canEnterRoom
                  ? "Setting up your account — this takes a moment."
                  : "Enter the 6-character code shared by the host."}
            </p>
            <div className="dash-join-row">
              <input
                className="dash-code-input"
                value={joinCode}
                onChange={e => { setJoinCode(e.target.value.toUpperCase()); setJoinError(""); }}
                onKeyDown={e => e.key === "Enter" && handleJoin()}
                placeholder="XXXXXX"
                maxLength={6}
                spellCheck={false}
                disabled={inSession || !canEnterRoom}
              />
              <button
                className="dash-btn-secondary"
                onClick={handleJoin}
                disabled={joining || inSession || !canEnterRoom}
              >
                {joining ? <span className="spinner-sm dark" /> : "Join"}
              </button>
            </div>
            {joinError && <p className="dash-join-error">{joinError}</p>}
          </div>
        </div>

        <div className="dash-profile-strip">
          <div className="dash-profile-item">
            <span className="dpi-label">Account</span>
            <span className="dpi-value">{authUser?.email}</span>
          </div>
          <div className="dash-profile-item">
            <span className="dpi-label">Display name</span>
            <span className="dpi-value">{displayName}</span>
          </div>
        </div>
      </main>
    </div>
  );
}

function IconVideo() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <rect x="2" y="5" width="14" height="14" rx="2" />
      <path d="M16 10l6-3v10l-6-3" />
    </svg>
  );
}

function IconLink() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <path d="M9 17H7a5 5 0 0 1 0-10h2" />
      <path d="M15 7h2a5 5 0 0 1 0 10h-2" />
      <line x1="8" y1="12" x2="16" y2="12" />
    </svg>
  );
}