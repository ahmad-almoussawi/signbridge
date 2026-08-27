// src/App.jsx
import { useState, useEffect } from "react";
import { useAuth } from "./hooks/useAuth";
import Landing from "./pages/Landing";
import Auth from "./pages/Auth";
import Dashboard from "./pages/Dashboard";
import Classroom from "./pages/Classroom";

const SESSION_KEY = "signbridge_room_session";

// Names that mean "we never actually resolved this user" — if a stored
// session carries one of these, it was snapshotted during the registration
// race and should be healed before the room is re-entered.
const PLACEHOLDER_NAMES = new Set(["", "User", "Anonymous", "undefined", "null"]);

export default function App() {
  const { authUser, profile, nameReady, loading } = useAuth();
  const [page, setPage] = useState("landing");
  // Restore the room session from sessionStorage during the initial render,
  // so a page refresh inside a meeting doesn't flash the landing page first.
  const [roomSession, setRoomSession] = useState(() => {
    try {
      const saved = sessionStorage.getItem(SESSION_KEY);
      return saved ? JSON.parse(saved) : null;
    } catch {
      sessionStorage.removeItem(SESSION_KEY);
      return null;
    }
  });

  const resolvedName = profile?.name || authUser?.displayName || "";

  // ── Heal a stored session that captured a placeholder name ───────────────
  // Only ever runs while OUTSIDE the room. useClassroom keys its WebSocket
  // effect on userName, so changing the name mid-meeting would tear down and
  // reconnect the room socket and force WebRTC to renegotiate.
  useEffect(() => {
    if (page === "room") return;
    if (!roomSession || !resolvedName) return;
    const storedName = roomSession.user?.name ?? "";
    if (!PLACEHOLDER_NAMES.has(storedName) && storedName === resolvedName) return;
    if (storedName === resolvedName) return;

    const healed = {
      ...roomSession,
      user: { ...roomSession.user, name: resolvedName, clientId: authUser?.uid ?? roomSession.user?.clientId },
    };
    // The healed name only becomes known after auth resolves, and the guards
    // above make this run at most once per session, so it cannot loop.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setRoomSession(healed);
    try {
      sessionStorage.setItem(SESSION_KEY, JSON.stringify(healed));
    } catch {
      // Storage unavailable (private mode / quota) — non-fatal.
    }
  }, [page, roomSession, resolvedName, authUser?.uid]);

  // ── Drop any stored session that belongs to a different account ──────────
  useEffect(() => {
    if (loading || !roomSession) return;
    if (!authUser) {
      // Clearing state in response to sign-out is a reset driven by an
      // external system (Firebase auth), not derived render state.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setRoomSession(null);
      sessionStorage.removeItem(SESSION_KEY);
      return;
    }
    if (roomSession.user?.clientId && roomSession.user.clientId !== authUser.uid) {
      setRoomSession(null);
      sessionStorage.removeItem(SESSION_KEY);
      if (page === "room") setPage("dashboard");
    }
  }, [loading, authUser, roomSession, page]);

  // ── Route on auth resolution ─────────────────────────────────────────────
  useEffect(() => {
    if (loading) return;
    // Routing is driven by Firebase auth resolving; the functional updater
    // keeps the current page when it is already valid, so this settles in one
    // pass rather than cascading.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPage((current) => {
      if (authUser) {
        // Already somewhere valid for a signed-in user — leave it alone,
        // so a page refresh inside a meeting doesn't bounce to the dashboard.
        if (current === "room" || current === "dashboard") return current;
        return "dashboard";
      }
      return "landing";
    });
  }, [loading, authUser]);

  // ── Guard: never render a signed-out user into a private page ────────────
  useEffect(() => {
    if (loading) return;
    /* eslint-disable react-hooks/set-state-in-effect -- these are navigation
       guards against an external auth state; each condition is mutually
       exclusive with the resulting page, so they cannot re-trigger. */
    if (!authUser && (page === "dashboard" || page === "room")) setPage("auth");
    if (authUser && page === "auth") setPage("dashboard");
    if (page === "room" && !roomSession) setPage("dashboard");
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [loading, authUser, page, roomSession]);

  const handleEnterRoom = (user, roomId) => {
    const session = { user, roomId };
    setRoomSession(session);
    try {
      sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
    } catch {
      // Storage unavailable (private mode / quota) — non-fatal.
    }
    setPage("room");
  };

  const handleLeaveRoom = () => {
    setRoomSession(null);
    sessionStorage.removeItem(SESSION_KEY);
    setPage("dashboard");
  };

  const handleRejoin = () => {
    if (roomSession) setPage("room");
  };

  if (loading) return <FullScreenSpinner />;

  if (page === "landing") {
    return <Landing onEnter={() => setPage(authUser ? "dashboard" : "auth")} />;
  }

  if (page === "auth") {
    if (authUser) return <FullScreenSpinner />; // effect above redirects
    return <Auth onSuccess={() => setPage("dashboard")} onBack={() => setPage("landing")} />;
  }

  if (page === "dashboard") {
    if (!authUser) return <FullScreenSpinner />;
    return (
      <Dashboard
        authUser={authUser}
        profile={profile}
        nameReady={nameReady}
        onEnterRoom={handleEnterRoom}
        onBack={() => setPage("landing")}
        activeSession={roomSession}
        onRejoin={handleRejoin}
      />
    );
  }

  if (page === "room") {
    if (!authUser || !roomSession) return <FullScreenSpinner />;
    return (
      <Classroom
        user={roomSession.user}
        roomId={roomSession.roomId}
        onLeave={handleLeaveRoom}
      />
    );
  }

  return null;
}

function FullScreenSpinner() {
  return (
    <div
      style={{
        minHeight: "100vh",
        background: "#14151a",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <div
        style={{
          width: 28,
          height: 28,
          border: "2px solid rgba(244,242,236,0.12)",
          borderTopColor: "#cc6b3a",
          borderRadius: "50%",
          animation: "spin 0.8s linear infinite",
        }}
      />
      <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
    </div>
  );
}