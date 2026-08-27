// src/pages/Classroom.jsx
import { useState, useRef, useEffect, useCallback, useReducer, useMemo } from "react";
import { useClassroom } from "../hooks/useClassroom";
import { useCamera } from "../hooks/useCamera";
import { useWebRTC } from "../hooks/useWebRTC";
import { CameraSelector } from "../components/CameraSelector";
import { useCaptions } from "../hooks/useCaptions";
import { useTTS } from "../hooks/useTTS";
import { useAvatarSign } from "../hooks/useAvatarSign";
import Logo from "../components/Logo";
import { SignLandmarkOverlay } from "../components/SignLandmarkOverlay";
import { SignFeedback } from "../components/SignFeedback";
import { useSignRecognition } from "../hooks/useSignRecognition";
import { SignAvatar3D } from "../components/SignAvatar3D";
import "./Classroom.css";


const HOST_TILE_SIZE  = 300;
const GUEST_TILE_SIZE = 160;
const MIN_TILE_SIZE   = 110;
const MAX_TILE_SIZE   = 480;

function tilesReducer(state, action) {
  switch (action.type) {
    case "INIT": {
      const existing = new Set(state.map((t) => t.id));
      const incoming = action.users.filter((u) => !existing.has(u.id));
      const base = [...state];
      incoming.forEach((u, i) => {
        base.push({ id: u.id, order: base.length + i, size: u.isHost ? HOST_TILE_SIZE : GUEST_TILE_SIZE });
      });
      const keep = new Set(action.users.map((u) => u.id));
      return base.filter((t) => keep.has(t.id)).map((t, i) => ({ ...t, order: i }));
    }
    case "RESIZE":
      return state.map((t) =>
        t.id === action.id
          ? { ...t, size: Math.min(MAX_TILE_SIZE, Math.max(MIN_TILE_SIZE, action.size)) }
          : t
      );
    case "REORDER": {
      const from = state.find((t) => t.id === action.fromId);
      const to   = state.find((t) => t.id === action.toId);
      if (!from || !to) return state;
      return state.map((t) => {
        if (t.id === action.fromId) return { ...t, order: to.order };
        if (t.id === action.toId)   return { ...t, order: from.order };
        return t;
      });
    }
    default:
      return state;
  }
}

export default function Classroom({ user, roomId, onLeave }) {
  const [isDeaf, setIsDeaf] = useState(false);
  const [showSkeleton, setShowSkeleton] = useState(true);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const landmarksRef = useRef(null); // populated by SignLandmarkOverlay each MediaPipe frame
  const selfVideoRef = useRef(null); // the <video> element for the local/self tile — used to crop the right-hand image for the letter model

  const [chatOpen,   setChatOpen]   = useState(false);
  const [avatarOpen, setAvatarOpen] = useState(false);
  const [unread,     setUnread]     = useState(0);
  const [avatarPanelWidth, setAvatarPanelWidth] = useState(300);

  const effectiveUser = useMemo(() => ({ ...user, isDeaf }), [user, isDeaf]);

  const { status, messages, users, startSession, endSession, sendMessage, wsRef, updateDeafStatus } =
    useClassroom(effectiveUser, roomId);
  const { stream, devices, deviceId, selectDevice, stopVideo, restartVideo } = useCamera();
  const { remoteStreams, handleSignal } = useWebRTC(stream, wsRef, users, effectiveUser);
  const {
    captions,
    clearAvatarQueue,
    startStreaming,
    stopStreaming,
  } = useCaptions(roomId, effectiveUser.clientId, isDeaf);


  const { signQueue, consumeSign, clearSignQueue } = useAvatarSign(isDeaf);

  const [input,  setInput]  = useState("");
  const [micOn,  setMicOn]  = useState(true);
  const [camOn,  setCamOn]  = useState(true);
  const messagesEndRef  = useRef(null);
  const streamingRef    = useRef(false);
  const prevMsgCount    = useRef(0);

  const isHost    = effectiveUser.role === "host";
  const isActive  = status === "active";
  const isWaiting = ["waiting", "ready", "connecting"].includes(status);

  const { signStatus } = useSignRecognition({
    getLatestLandmarks: () => landmarksRef.current,
    getVideoEl: () => selfVideoRef.current,
    active: isDeaf && isActive,
    roomId,
    clientId: effectiveUser.clientId,
  });

  useTTS(isDeaf);

  const [tiles, dispatchTiles] = useReducer(tilesReducer, []);

  useEffect(() => {
    dispatchTiles({
      type: "INIT",
      users: users.map((u) => ({ id: u.client_id, isHost: u.role === "host" })),
    });
  }, [users]);

  useEffect(() => {
    if (chatOpen) {
      messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [messages, chatOpen]);

  useEffect(() => {
    if (messages.length > prevMsgCount.current) {
      if (!chatOpen) {
        setUnread((u) => u + (messages.length - prevMsgCount.current));
      }
    }
    prevMsgCount.current = messages.length;
  }, [messages, chatOpen]);

  useEffect(() => {
    // Clearing the unread badge when the panel opens; setting 0 twice is a
    // no-op, so this settles immediately and cannot cascade.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (chatOpen) setUnread(0);
  }, [chatOpen]);

  const [toast, setToast] = useState(null);
  const toastTimerRef = useRef(null);

  useEffect(() => {
    if (messages.length === 0) return;
    const latest = messages[messages.length - 1];
    if (!latest.isSelf && !chatOpen) {
      clearTimeout(toastTimerRef.current);
      // The toast reacts to an incoming message (an external WebSocket event)
      // and is keyed on `messages`, so it fires once per received message.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setToast({ from: latest.from, text: latest.text, hiding: false });
      toastTimerRef.current = setTimeout(() => {
        setToast((t) => t ? { ...t, hiding: true } : null);
        setTimeout(() => setToast(null), 280);
      }, 4000);
    }
  }, [messages]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (chatOpen && toast) {
      clearTimeout(toastTimerRef.current);
      // Dismisses the toast once the chat panel shows the same message;
      // guarded on `toast` being non-null, so it runs at most once per toast.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setToast(null);
    }
  }, [chatOpen]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    // Opening the avatar panel is a one-time reset when the user's
    // deaf/hearing role changes; setting true repeatedly is a no-op.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (isDeaf) { clearAvatarQueue(); clearSignQueue(); setAvatarOpen(true); }
  }, [isDeaf, clearAvatarQueue, clearSignQueue]);

  useEffect(() => {
    if (!isActive) { clearAvatarQueue(); clearSignQueue(); }
  }, [isActive, clearAvatarQueue, clearSignQueue]);

  useEffect(() => {
    if (isActive && !isDeaf && stream) {
      if (!streamingRef.current) { streamingRef.current = true; startStreaming(stream); }
    } else {
      if (streamingRef.current) { streamingRef.current = false; stopStreaming(); }
    }
    return () => {
      if (streamingRef.current) { streamingRef.current = false; stopStreaming(); }
    };
  }, [isActive, isDeaf, stream]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const handler = (e) => handleSignal(e.detail);
    window.addEventListener("webrtc-signal", handler);
    return () => window.removeEventListener("webrtc-signal", handler);
  }, [handleSignal]);

  const handleSend = () => {
    if (!input.trim()) return;
    sendMessage(input.trim());
    setInput("");
  };

  const handleEndSession = useCallback(() => {
    endSession();
    clearAvatarQueue();
    clearSignQueue();
  }, [endSession, clearAvatarQueue, clearSignQueue]);

  const toggleCam = useCallback(() => {
    if (camOn) stopVideo(); else restartVideo();
    setCamOn((v) => !v);
  }, [camOn, stopVideo, restartVideo]);

  const toggleMic = useCallback(() => {
    stream?.getAudioTracks().forEach((t) => { t.enabled = !t.enabled; });
    setMicOn((v) => !v);
  }, [stream]);

  const toggleDeaf = useCallback(() => {
    setIsDeaf((v) => { const next = !v; updateDeafStatus(next); return next; });
  }, [updateDeafStatus]);

  const AVATAR_PANEL_MIN = 280;
  const AVATAR_PANEL_MAX = 720;

  const startAvatarPanelResize = useCallback((e) => {
    e.preventDefault(); e.stopPropagation();
    const startX = e.clientX ?? e.touches?.[0]?.clientX;
    const startWidth = avatarPanelWidth;
    const onMove = (ev) => {
      const cx = ev.clientX ?? ev.touches?.[0]?.clientX;
      // Panel sits on the right edge, so dragging left (negative delta) grows it.
      const delta = startX - cx;
      const next = Math.min(AVATAR_PANEL_MAX, Math.max(AVATAR_PANEL_MIN, startWidth + delta));
      setAvatarPanelWidth(next);
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      window.removeEventListener("touchmove", onMove);
      window.removeEventListener("touchend", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    window.addEventListener("touchmove", onMove, { passive: false });
    window.addEventListener("touchend", onUp);
  }, [avatarPanelWidth]);

  return (
    <div className="classroom">
      {/* ── Mobile-only backdrop for the sidebar drawer ── */}
      {sidebarOpen && <div className="sidebar-backdrop" onClick={() => setSidebarOpen(false)} />}

      {/* ── Sidebar ── */}
      <aside className={`sidebar ${sidebarOpen ? "sidebar-open" : ""}`}>
        <div className="sidebar-header">
          <Logo size={20} /><span>SignBridge</span>
          <button className="sidebar-close-btn" onClick={() => setSidebarOpen(false)} title="Close menu"><IconX /></button>
        </div>

        <div className="sidebar-section">
          <p className="sidebar-label">Room code</p>
          <div className="room-code-box">
            <span className="room-code-text">{roomId}</span>
            <button className="room-code-copy" onClick={() => navigator.clipboard.writeText(roomId)} title="Copy room code">
              <IconCopy />
            </button>
          </div>
        </div>

        <div className="sidebar-section">
          <p className="sidebar-label">Session</p>
          <div className={`session-status ${isActive ? "active" : "idle"}`}>
            <span className="status-dot" />
            {isActive ? "Live" : isHost ? "Not started" : isWaiting ? "Waiting" : "Ended"}
          </div>
        </div>

        <div className="sidebar-section">
          <p className="sidebar-label">You</p>
          <div className="user-item self">
            <span className={`user-avatar ${isHost ? "teacher" : "student"}`}>
              {effectiveUser.name[0].toUpperCase()}
            </span>
            <div className="user-info">
              <span className="user-name">{effectiveUser.name}</span>
              <span className={`user-tag ${isHost ? "host" : ""}`}>
                {isHost ? "Host" : "Guest"}{isDeaf ? " · Deaf mode" : ""}
              </span>
            </div>
          </div>
        </div>

        <div className="sidebar-section">
          <p className="sidebar-label">Participants ({users.length})</p>
          <div className="user-list">
            {users.filter((u) => u.client_id !== effectiveUser.clientId).map((u) => (
              <div key={u.client_id} className="user-item">
                <span className={`user-avatar ${u.role === "host" ? "teacher" : "student"}`}>
                  {u.name[0].toUpperCase()}
                </span>
                <div className="user-info">
                  <span className="user-name">{u.name}</span>
                  <span className={`user-tag ${u.role === "host" ? "host" : ""}`}>
                    {u.role === "host" ? "Host" : "Guest"}{u.is_deaf ? " · Deaf mode" : ""}
                  </span>
                </div>
              </div>
            ))}
            {users.filter((u) => u.client_id !== effectiveUser.clientId).length === 0 && (
              <p className="empty-note">No one else yet</p>
            )}
          </div>
        </div>

        <div className="sidebar-actions">
          <button className={`btn-deaf-toggle ${isDeaf ? "btn-deaf-on" : ""}`} onClick={toggleDeaf}>
            <IconSign />
            <span>{isDeaf ? "Deaf mode on" : "I'm deaf"}</span>
          </button>
          {isHost && !isActive && (
            <button className="btn-start" onClick={startSession} disabled={status === "connecting"}>
              <span className="btn-dot green" /> Start meeting
            </button>
          )}
          {isHost && isActive && (
            <button className="btn-end" onClick={handleEndSession}>End meeting</button>
          )}
          <button className="btn-leave" onClick={onLeave}>Leave</button>
        </div>
      </aside>

      {/* ── Main ── */}
      <main className="main-area">
        <header className="room-header">
          <button className="mobile-menu-btn" onClick={() => setSidebarOpen(true)} title="Menu">
            <IconMenu />
          </button>
          <div className="room-title-wrap">
            <h1 className="room-title">
              {isHost ? <>Room <span className="host-badge">Host</span></> : "Room"}
              <span style={{ marginLeft: "0.5rem", fontSize: "0.78rem", color: "var(--muted-dim)", fontWeight: 400, fontFamily: "var(--font-body)" }}>
                #{roomId}
              </span>
            </h1>
            <p className="room-sub">
              {isDeaf ? <><IconSign size={12} /> Deaf mode</> : <><IconMic size={12} /> Hearing mode</>} · {effectiveUser.name}
            </p>
          </div>

          <div className="header-right">
            {isDeaf && (
              <button
                className={`panel-toggle-btn ${avatarOpen ? "panel-toggle-active" : ""}`}
                onClick={() => { if (!avatarOpen) { clearAvatarQueue(); clearSignQueue(); } setAvatarOpen((v) => !v); }}
                title="Sign avatar"
              >
                <IconSign size={15} />
                <span className="panel-toggle-label">Avatar</span>
                {signQueue.length > 0 && (
                  <span className="unread-badge">{signQueue.length > 9 ? "9+" : signQueue.length}</span>
                )}
              </button>
            )}

            {isDeaf && (
              <button
                className={`panel-toggle-btn ${showSkeleton ? "panel-toggle-active" : ""}`}
                onClick={() => setShowSkeleton((v) => !v)}
                title={showSkeleton ? "Hide landmark skeleton" : "Show landmark skeleton"}
              >
                <IconSkeleton size={15} />
                <span className="panel-toggle-label">Skeleton</span>
              </button>
            )}

            <button
              className={`panel-toggle-btn ${chatOpen ? "panel-toggle-active" : ""} ${unread > 0 ? "has-unread" : ""}`}
              onClick={() => setChatOpen((v) => !v)}
              title="Chat"
            >
              <IconChat size={15} />
              <span className="panel-toggle-label">Chat</span>
              {unread > 0 && <span className="unread-badge">{unread > 9 ? "9+" : unread}</span>}
            </button>

            <ConnectionBadge status={status} />
          </div>
        </header>

        {/* Waiting screen */}
        {isWaiting && (
          <div className="waiting-screen">
            <div className="waiting-anim">
              <div className="pulse-ring" />
              {isHost ? <IconMic size={26} /> : <IconSignal size={26} />}
            </div>
            {isHost ? (
              <>
                <h2>Your room is ready</h2>
                <p>Share the code <strong style={{ color: "var(--signal-bright)" }}>{roomId}</strong> with participants, then start the meeting.</p>
                <div className="waiting-pills">
                  <div className="w-pill"><span className="w-dot green" />{users.length} connected</div>
                  <div className="w-pill"><span className="w-dot blue" />Room #{roomId}</div>
                </div>
                <button className="btn-start-large" onClick={startSession} disabled={status === "connecting"}>
                  Start meeting
                </button>
              </>
            ) : (
              <>
                <h2>Waiting for the host to start</h2>
                <p>You're connected to room <strong style={{ color: "var(--signal-bright)" }}>{roomId}</strong>. The meeting will begin shortly.</p>
                <div className="waiting-pills">
                  <div className="w-pill"><span className="w-dot green" />Connected</div>
                  <div className="w-pill"><span className="w-dot blue" />{isDeaf ? "Deaf mode" : "Mic ready"}</div>
                </div>
              </>
            )}
          </div>
        )}

        {/* Active session */}
        {isActive && (
          <div className="content-area">
            <div className="camera-section">
              <FlexVideoGrid
                user={effectiveUser}
                users={users}
                micOn={micOn}
                camOn={camOn}
                localStream={stream}
                remoteStreams={remoteStreams}
                tiles={tiles}
                dispatchTiles={dispatchTiles}
                showSkeleton={showSkeleton}
                onResults={(r) => { landmarksRef.current = r; }}
                onVideoRef={(el) => { selfVideoRef.current = el; }}
                signStatus={isDeaf ? signStatus : undefined}
              />

              {captions.length > 0 && (
                <div className="captions-overlay">
                  {captions.map((c, i) => {
                    const isSelf = c.clientId === effectiveUser.clientId;
                    return (
                      <div
                        key={i}
                        className={`caption-bubble ${isSelf ? "caption-self" : ""} ${c.isSign ? "caption-sign" : "caption-speech"}`}
                      >
                        <span className="caption-name">
                          {c.isSign && <span className="caption-sign-icon" title="Signed by deaf participant"><IconSign size={11} /></span>}
                          {isSelf
                            ? (c.isSign ? "You (signing)" : "You (saying)")
                            : c.speakerName}
                        </span>
                        <span className="caption-text">{c.text}</span>
                      </div>
                    );
                  })}
                </div>
              )}

              <div className="controls-bar">
                <ControlBtn active={micOn} onIcon={<IconMic />} offIcon={<IconMicOff />} label={micOn ? "Mic on" : "Mic off"} onClick={toggleMic} danger={!micOn} />
                <ControlBtn active={camOn} onIcon={<IconCam />} offIcon={<IconCamOff />} label={camOn ? "Cam on" : "Cam off"} onClick={toggleCam} danger={!camOn} />
                <CameraSelector devices={devices} deviceId={deviceId} onSelect={selectDevice} />
                {isHost && (
                  <button className="ctrl-btn ctrl-end" onClick={handleEndSession}>
                    End
                  </button>
                )}
              </div>
            </div>

            {/* Avatar panel — Three.js sign avatar for deaf users */}
            {isDeaf && avatarOpen && (
              <div className="avatar-panel" style={{ width: `${avatarPanelWidth}px` }}>
                <div
                  className="avatar-panel-resize-handle"
                  onMouseDown={startAvatarPanelResize}
                  onTouchStart={startAvatarPanelResize}
                  title="Drag to resize"
                />
                <div className="avatar-panel-header">
                  <span className="avatar-panel-icon"><IconSign size={17} /></span>
                  <div>
                    <p className="avatar-panel-title">Sign avatar</p>
                    <p className="avatar-panel-sub">
                      {signQueue.length > 0
                        ? `${signQueue.length} sign${signQueue.length !== 1 ? "s" : ""} queued`
                        : "Listening for speech"}
                    </p>
                  </div>
                  <button className="panel-close-btn" onClick={() => setAvatarOpen(false)} title="Close"><IconX /></button>
                </div>

                <div className="avatar-panel-body avatar-panel-body--3d">
                  <SignAvatar3D
                    signQueue={signQueue}
                    onWordDone={consumeSign}
                    active={isDeaf && isActive}
                  />
                </div>

                <div className="avatar-panel-footer">
                  <p>3D avatar animates recognised signs from keypoint data</p>
                </div>
              </div>
            )}

            {/* Chat panel */}
            {chatOpen && (
              <div className="chat-area">
                <div className="chat-header">
                  <span className="chat-header-label"><IconChat size={14} /> Chat</span>
                  <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
                    <span className="chat-count">{messages.length} messages</span>
                    <button className="panel-close-btn" onClick={() => setChatOpen(false)} title="Close"><IconX /></button>
                  </div>
                </div>
                <div className="chat-messages">
                  {messages.length === 0 && (
                    <p className="chat-empty">Messages will appear here for everyone</p>
                  )}
                  {messages.map((m, i) => <ChatMessage key={i} m={m} self={m.isSelf} />)}
                  <div ref={messagesEndRef} />
                </div>
                <div className="chat-input-row">
                  <input
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && handleSend()}
                    placeholder="Message everyone"
                    className="chat-input"
                    autoFocus
                  />
                  <button className="chat-send" onClick={handleSend} disabled={!input.trim()}><IconSend /></button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Ended */}
        {!isWaiting && !isActive && (
          <div className="waiting-screen">
            <h2>Meeting ended</h2>
            <p>The host ended the meeting or the connection was lost.</p>
            <button className="btn-start-large" onClick={onLeave}>Back to dashboard</button>
          </div>
        )}
      </main>

      {/* ── Message toast ── */}
      {toast && (
        <div
          className={`msg-toast ${toast.hiding ? "toast-hiding" : ""}`}
          onClick={() => { setChatOpen(true); setToast(null); }}
          title="Click to open chat"
        >
          <span className="toast-icon"><IconChat size={16} /></span>
          <div className="toast-body">
            <span className="toast-sender">{toast.from}</span>
            <span className="toast-text">{toast.text}</span>
            <span className="toast-hint">Click to open chat</span>
          </div>
        </div>
      )}
    </div>
  );
}

// ── VideoGrid ──────────────────────────────────────────────────────────────────
// A single reflowing mosaic, like the gallery view in Meet/Zoom/Discord — not a
// fixed spotlight-plus-sidebar split. That matters here because the avatar panel
// and chat panel can both slide in from the right at the same time, so the grid
// needs to gracefully reflow into whatever width is left rather than fight a
// pinned-center layout for space. The host is simply the first, larger tile in
// that flow. Every tile is a perfect square — resizing only ever changes one
// number (size), so a tile can never be dragged into a stretched rectangle.
function FlexVideoGrid({ user, users, micOn, camOn, localStream, remoteStreams, tiles, dispatchTiles, showSkeleton, onResults, onVideoRef, signStatus }) {
  const containerRef = useRef(null);

  const sorted = [...tiles]
    .sort((a, b) => a.order - b.order)
    .map((tile) => { const u = users.find((u) => u.client_id === tile.id); return { ...tile, user: u }; })
    .filter((t) => t.user);

  const hostTile   = sorted.find((t) => t.user.role === "host");
  const guestTiles = sorted.filter((t) => t.user.role !== "host");
  const ordered    = hostTile ? [hostTile, ...guestTiles] : guestTiles;

  const startResize = useCallback((e, tileId) => {
    e.preventDefault(); e.stopPropagation();
    const tile = tiles.find((t) => t.id === tileId);
    if (!tile) return;
    const startX = e.clientX ?? e.touches?.[0]?.clientX;
    const startY = e.clientY ?? e.touches?.[0]?.clientY;
    const startSize = tile.size;
    const onMove = (ev) => {
      const cx = ev.clientX ?? ev.touches?.[0]?.clientX;
      const cy = ev.clientY ?? ev.touches?.[0]?.clientY;
      // Average the horizontal + vertical drag so it feels natural from any
      // angle, but only ever produces a single value — width and height
      // move together, so the tile stays square no matter what.
      const delta = ((cx - startX) + (cy - startY)) / 2;
      dispatchTiles({ type: "RESIZE", id: tileId, size: startSize + delta });
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      window.removeEventListener("touchmove", onMove);
      window.removeEventListener("touchend", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    window.addEventListener("touchmove", onMove, { passive: false });
    window.addEventListener("touchend", onUp);
  }, [tiles, dispatchTiles]);

  return (
    <div className="video-grid" ref={containerRef}>
      {ordered.map((tile) => {
        const u = tile.user;
        const isSelf     = u.client_id === user.clientId;
        const isHostTile = u.role === "host";
        const tileStream = isSelf ? localStream : (remoteStreams[u.client_id] ?? null);
        return (
          <div key={tile.id}
            className={`flex-tile ${isSelf ? "tile-self" : ""} ${isHostTile ? "tile-host" : ""}`}
            style={{ width: `${tile.size}px` }}
          >
            <VideoTileInner
              name={u.name} isHost={isHostTile} isSelf={isSelf} isDeaf={u.is_deaf}
              micOn={isSelf ? micOn : true} camOn={isSelf ? camOn : true} stream={tileStream}
              showSkeleton={showSkeleton}
              onResults={isSelf ? onResults : undefined}
              onVideoRef={isSelf ? onVideoRef : undefined}
              signStatus={isSelf ? signStatus : undefined}
            />
            <div className="tile-resize-handle"
              onMouseDown={(e) => startResize(e, tile.id)}
              onTouchStart={(e) => startResize(e, tile.id)}
              title="Drag to resize"
            >
              <svg width="10" height="10" viewBox="0 0 10 10" fill="none">
                <path d="M2 9L9 2M5 9L9 5M9 9V9" stroke="rgba(244,242,236,0.5)" strokeWidth="1.5" strokeLinecap="round"/>
              </svg>
            </div>
          </div>
        );
      })}
    </div>
  );
}

// ── VideoTileInner ─────────────────────────────────────────────────────────────
function VideoTileInner({ name, isHost, isSelf, isDeaf, micOn, camOn, stream, showSkeleton, onResults, onVideoRef, signStatus }) {
  const videoRef = useRef(null);
  const setVideoRef = useCallback((el) => {
    videoRef.current = el;
    onVideoRef?.(el);
  }, [onVideoRef]);
  const initials = name ? name.split(" ").map((w) => w[0]).join("").slice(0, 2).toUpperCase() : "?";
  const color    = isHost ? "var(--signal-bright)" : "var(--paper)";

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    if (stream) {
      if (video.srcObject !== stream) { video.srcObject = stream; video.play().catch(() => {}); }
    } else {
      video.srcObject = null;
    }
  }, [stream]);

  const hasVideo = camOn && stream && stream.getVideoTracks().length > 0;

  // Show landmark skeleton only on the deaf user's own tile, and only when toggled on
  const showLandmarks = isSelf && isDeaf && showSkeleton;

  return (
    <div className="video-tile-inner">
      <div className="tile-feed" style={{ position: "relative" }}>
        <video ref={setVideoRef} autoPlay playsInline muted={isSelf}
          style={{
            width: "100%", height: "100%",
            objectFit: "contain",
            background: "var(--ink)",
            display: hasVideo ? "block" : "none",
          }}
        />
        {!hasVideo && (
          <div className="cam-off">
            <span className="cam-avatar" style={{ background: isHost ? "var(--signal-dim)" : "rgba(155,154,148,0.15)", color }}>{initials}</span>
          </div>
        )}
        {/* Landmark skeleton overlay — only for deaf user's own tile */}
        <SignLandmarkOverlay videoRef={videoRef} active={showLandmarks} onResults={onResults} />

        {/* Private "did my sign register?" indicator — self view only, never
            shown to other participants and never mixed into the caption feed */}
        {isSelf && isDeaf && signStatus && <SignFeedback status={signStatus} />}
      </div>
      <div className="tile-bar">
        <div className="tile-name-row">
          {isHost && <span className="tile-host-badge">HOST</span>}
          {isDeaf  && <span className="tile-deaf-badge" title="Deaf mode"><IconSign size={12} /></span>}
          <span className="tile-name">{name}{isSelf ? " (you)" : ""}</span>
        </div>
        <div className="tile-icons">
          {!micOn && <span className="tile-icon muted" title="Muted"><IconMicOff size={13} /></span>}
          {!camOn && <span className="tile-icon muted" title="Camera off"><IconCamOff size={13} /></span>}
        </div>
      </div>
    </div>
  );
}

// ── ChatMessage ────────────────────────────────────────────────────────────────
function ChatMessage({ m, self }) {
  return (
    <div className={`chat-msg ${self ? "msg-self" : ""}`}>
      <div className="msg-header">
        <span className="msg-sender">{m.from}</span>
        {m.role === "host" && <span className="msg-role-badge">Host</span>}
        <span className="msg-time">{m.time}</span>
      </div>
      <span className="msg-text">{m.text}</span>
    </div>
  );
}

// ── Helpers ────────────────────────────────────────────────────────────────────
function ControlBtn({ active, onIcon, offIcon, label, onClick, danger }) {
  return (
    <button className={`ctrl-btn ${!active || danger ? "ctrl-off" : ""}`} onClick={onClick} title={label}>
      <span className="ctrl-icon">{active ? onIcon : offIcon}</span>
      <span className="ctrl-label">{label}</span>
    </button>
  );
}

function ConnectionBadge({ status }) {
  const map = {
    connecting: { label: "Connecting",   cls: "badge-connecting" },
    waiting:    { label: "Connected",    cls: "badge-connected"  },
    ready:      { label: "Ready",        cls: "badge-connected"  },
    active:     { label: "Meeting live", cls: "badge-live"       },
    error:      { label: "Disconnected", cls: "badge-error"      },
  };
  const b = map[status] || map.connecting;
  return <span className={`conn-badge ${b.cls}`}>{b.label}</span>;
}

// ── Icons (line-style, no emoji) ────────────────────────────────────────────────
function IconCopy({ size = 13 }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="9" y="9" width="13" height="13" rx="2" /><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" /></svg>;
}
function IconSign({ size = 16 }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M18 11V9a2 2 0 0 0-4 0v2" /><path d="M14 10V8a2 2 0 0 0-4 0v2" /><path d="M10 9.5V5a2 2 0 0 0-4 0v9" /><path d="M18 11a2 2 0 1 1 4 0v3a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L8 15" /></svg>;
}
function IconMic({ size = 18 }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3z" /><path d="M19 10v2a7 7 0 0 1-14 0v-2" /><line x1="12" y1="19" x2="12" y2="22" /><line x1="8" y1="22" x2="16" y2="22" /></svg>;
}
function IconMicOff({ size = 18 }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><line x1="2" y1="2" x2="22" y2="22" /><path d="M9 9v3a3 3 0 0 0 5.12 2.12" /><path d="M15 9.34V5a3 3 0 0 0-5.94-.6" /><path d="M19 10v2a7 7 0 0 1-11.86 5.07" /><path d="M5 10v2a7 7 0 0 0 1.27 4.02" /><line x1="12" y1="19" x2="12" y2="22" /></svg>;
}
function IconCam({ size = 18 }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="2" y="5" width="14" height="14" rx="2" /><path d="M16 10l6-3v10l-6-3" /></svg>;
}
function IconCamOff({ size = 18 }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M16 16v1a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h2" /><path d="M9 5h5a2 2 0 0 1 2 2v5" /><path d="M22 7l-6 3" /><line x1="2" y1="2" x2="22" y2="22" /></svg>;
}
function IconEnd({ size = 17 }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M10.68 13.31a16 16 0 0 0 3.41 2.6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92" /><path d="M2 8.5l1.5-1.5" /><path d="M22 2L2 22" /><path d="M9.5 4.5A2 2 0 0 1 11 4h3a2 2 0 0 1 2 2v3" /></svg>;
}
function IconChat({ size = 16 }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" /></svg>;
}
function IconSend() {
  return <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="12" y1="19" x2="12" y2="5" /><polyline points="5 12 12 5 19 12" /></svg>;
}
function IconMenu({ size = 19 }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><line x1="3" y1="6" x2="21" y2="6" /><line x1="3" y1="12" x2="21" y2="12" /><line x1="3" y1="18" x2="21" y2="18" /></svg>;
}
function IconX() {
  return <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>;
}
function IconSignal({ size = 22 }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M2 13a18 18 0 0 1 20 0" /><path d="M6 17a10 10 0 0 1 12 0" /><line x1="12" y1="21" x2="12" y2="21.01" /></svg>;
}
function IconSkeleton({ size = 16 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="4" r="2" />
      <path d="M12 6v5" />
      <path d="M8 9l4 2 4-2" />
      <path d="M10 11l-2 5" />
      <path d="M14 11l2 5" />
      <path d="M8 16l-1 4" />
      <path d="M16 16l1 4" />
    </svg>
  );
}

// ── AvatarWordPlayer ────────────────────────────────────────────────────────────
const WORD_DISPLAY_MS = 320;

function AvatarWordPlayer({ queue, onWordDone }) {
  const timerRef     = useRef(null);
  const onWordDoneRef = useRef(onWordDone);
  useEffect(() => { onWordDoneRef.current = onWordDone; }, [onWordDone]);

  const current = queue[0] ?? null;

  useEffect(() => {
    if (!current) return;
    clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => onWordDoneRef.current(), WORD_DISPLAY_MS);
    return () => clearTimeout(timerRef.current);
  }, [current?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!current) {
    return (
      <div className="avatar-placeholder">
        <div className="avatar-silhouette">
          <svg viewBox="0 0 120 180" fill="none" xmlns="http://www.w3.org/2000/svg">
            <circle cx="60" cy="38" r="22" fill="rgba(244,242,236,0.06)" stroke="rgba(244,242,236,0.25)" strokeWidth="1.5"/>
            <path d="M32 80 C32 68 42 60 60 60 C78 60 88 68 88 80 L92 130 L28 130 Z" fill="rgba(244,242,236,0.04)" stroke="rgba(244,242,236,0.2)" strokeWidth="1.5"/>
            <path d="M32 82 C20 88 12 100 16 114 C18 120 26 118 28 112 C30 106 34 102 40 100" fill="none" stroke="rgba(204,107,58,0.4)" strokeWidth="2" strokeLinecap="round"/>
            <path d="M88 82 C100 88 108 100 104 114 C102 120 94 118 92 112 C90 106 86 102 80 100" fill="none" stroke="rgba(204,107,58,0.4)" strokeWidth="2" strokeLinecap="round"/>
            <path d="M44 130 L40 170" stroke="rgba(244,242,236,0.2)" strokeWidth="2" strokeLinecap="round"/>
            <path d="M76 130 L80 170" stroke="rgba(244,242,236,0.2)" strokeWidth="2" strokeLinecap="round"/>
            <circle cx="16" cy="116" r="6" fill="rgba(204,107,58,0.15)" stroke="rgba(204,107,58,0.45)" strokeWidth="1">
              <animate attributeName="r" values="5;8;5" dur="2s" repeatCount="indefinite"/>
              <animate attributeName="opacity" values="0.5;1;0.5" dur="2s" repeatCount="indefinite"/>
            </circle>
          </svg>
        </div>
        <div className="avatar-status">
          <div className="avatar-status-dot" />
          <span>Waiting for speech</span>
        </div>
      </div>
    );
  }

  const upcoming = queue.slice(1, 5);

  return (
    <div className="avatar-word-player">
      <div className="avatar-current-word">
        <div className="avatar-word-label">Signing now</div>
        <div className="avatar-word-text">{current.word}</div>
        <div className="avatar-word-bar">
          <div className="avatar-word-bar-fill" style={{ animationDuration: `${WORD_DISPLAY_MS}ms` }} key={current.id} />
        </div>
      </div>

      {upcoming.length > 0 && (
        <div className="avatar-upcoming">
          <span className="avatar-upcoming-label">Up next</span>
          <div className="avatar-upcoming-words">
            {upcoming.map((entry, i) => (
              <span key={entry.id} className="avatar-upcoming-word" style={{ opacity: 1 - i * 0.18 }}>
                {entry.word}
              </span>
            ))}
          </div>
        </div>
      )}

      <div className="avatar-silhouette avatar-silhouette-signing">
        <svg viewBox="0 0 120 180" fill="none" xmlns="http://www.w3.org/2000/svg">
          <circle cx="60" cy="38" r="22" fill="rgba(244,242,236,0.06)" stroke="rgba(244,242,236,0.25)" strokeWidth="1.5"/>
          <path d="M32 80 C32 68 42 60 60 60 C78 60 88 68 88 80 L92 130 L28 130 Z" fill="rgba(244,242,236,0.04)" stroke="rgba(244,242,236,0.2)" strokeWidth="1.5"/>
          <path d="M32 82 C20 88 12 100 16 114 C18 120 26 118 28 112 C30 106 34 102 40 100" fill="none" stroke="rgba(204,107,58,0.7)" strokeWidth="2.5" strokeLinecap="round">
            <animateTransform attributeName="transform" type="rotate" values="0 32 82;-8 32 82;0 32 82" dur="0.8s" repeatCount="indefinite"/>
          </path>
          <path d="M88 82 C100 88 108 100 104 114 C102 120 94 118 92 112 C90 106 86 102 80 100" fill="none" stroke="rgba(204,107,58,0.7)" strokeWidth="2.5" strokeLinecap="round">
            <animateTransform attributeName="transform" type="rotate" values="0 88 82;10 88 82;0 88 82" dur="0.8s" repeatCount="indefinite"/>
          </path>
          <path d="M44 130 L40 170" stroke="rgba(244,242,236,0.2)" strokeWidth="2" strokeLinecap="round"/>
          <path d="M76 130 L80 170" stroke="rgba(244,242,236,0.2)" strokeWidth="2" strokeLinecap="round"/>
        </svg>
      </div>
    </div>
  );
}