// src/hooks/useClassroom.js
import { useEffect, useRef, useState, useCallback } from "react";
import { WS_BASE as BASE } from "../config";

const WS_BASE = `${BASE}/ws/room`;

export function useClassroom(user, roomId) {
  const wsRef   = useRef(null);
  const userRef = useRef(user);
  useEffect(() => { userRef.current = user; }, [user]);

  const [status,   setStatus]   = useState("connecting");
  const [messages, setMessages] = useState([]);
  const [users,    setUsers]    = useState([]);


  const clientId = user?.clientId;
  const userName = user?.name;

  useEffect(() => {
    if (!clientId || !roomId) return;

    let ws;
    let cancelled = false;

    const params = new URLSearchParams({
      name:      userName ?? "Anonymous",
      is_deaf:   userRef.current?.isDeaf ? "true" : "false",
      client_id: clientId,
    });

    ws = new WebSocket(`${WS_BASE}/${roomId}?${params}`);
    wsRef.current = ws;

    ws.onopen = () => {
      if (cancelled) { ws.close(); return; }
    };

    ws.onmessage = (e) => {
      if (cancelled) return;
      const msg = JSON.parse(e.data);
      const currentUser = userRef.current;

      switch (msg.type) {
        case "user_joined":
        case "user_left":
          setUsers(msg.users || []);
          break;
        case "session_start":
          setStatus("active");
          break;
        case "caption":
        case "caption_delta":
          window.dispatchEvent(new CustomEvent("caption-event", { detail: msg }));
          break;
        case "sign_caption":
          // Deaf user signed a word — show it to ALL participants with a sign flag
          window.dispatchEvent(new CustomEvent("caption-event", {
            detail: {
              type:         "caption",
              text:         msg.text,
              client_id:    msg.client_id,
              speaker_name: msg.speaker_name,
              confidence:   msg.confidence,
              isSign:       true,   // ← tells the caption renderer to style it differently
            }
          }));
          break;
        case "session_end":
          setStatus("waiting");
          break;
        case "waiting":
          setStatus("waiting");
          break;
        case "ready":
          setStatus("ready");
          break;
        case "message": {
          const time = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
          setMessages((prev) => [
            ...prev,
            {
              from:   msg.from,
              role:   msg.role,
              text:   msg.text,
              time,
              isSelf: msg.client_id === currentUser?.clientId,
            },
          ]);
          break;
        }
        case "user_updated":
          setUsers(msg.users || []);
          break;
        case "tts_audio":

          window.dispatchEvent(new CustomEvent("tts-audio", { detail: msg }));
          break;
        case "avatar_sign":
          window.dispatchEvent(new CustomEvent("avatar-sign", { detail: msg }));
          break;
        case "webrtc_offer":
        case "webrtc_answer":
        case "webrtc_ice":
          window.dispatchEvent(new CustomEvent("webrtc-signal", { detail: msg }));
          break;
        default:
          break;
      }
    };

    ws.onerror = () => {
      if (cancelled) return;
      setStatus("error");
    };

    ws.onclose = () => {
      if (cancelled) return;
      setStatus("error");
    };

    return () => {
      cancelled = true;
      wsRef.current = null;
      ws.close();
    };

  }, [clientId, roomId, userName]);

  const safeSend = useCallback((data) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify(data));
    }
  }, []);

  const startSession  = useCallback(() => safeSend({ type: "start_session" }), [safeSend]);
  const endSession    = useCallback(() => { safeSend({ type: "end_session" }); setStatus("waiting"); }, [safeSend]);
  const sendMessage   = useCallback((text) => safeSend({ type: "message", text }), [safeSend]);

  // ── Deaf toggle: send over existing socket, no reconnect ──────────────────
  const updateDeafStatus = useCallback((isDeaf) => {
    safeSend({ type: "update_deaf", is_deaf: isDeaf });
  }, [safeSend]);

  return { status, messages, users, startSession, endSession, sendMessage, wsRef, updateDeafStatus };
}