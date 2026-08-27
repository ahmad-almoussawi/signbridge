// src/hooks/useSignRecognition.js

import { useEffect, useRef, useCallback, useState } from "react";
import { WS_BASE as BASE } from "../config";

const WS_BASE = `${BASE}/ws/sign`;

// Verbose recognition tracing. `import.meta.env.DEV` is statically replaced by
// Vite, so these calls are dead-code-eliminated from production builds.
const debug = import.meta.env.DEV
  ? (...args) => console.log(...args)
  : () => {};

const CAPTURE_FPS         = 10;
const CAPTURE_INTERVAL_MS = 1000 / CAPTURE_FPS;
const CROP_SIZE           = 224;   // model's expected input size
const JPEG_QUALITY        = 0.85;

const HOLD_SECONDS     = 0.5;
const SILENCE_SECONDS  = 2.0;
const CONFIRM_FLASH_MS = 700;

const IDLE_STATUS = { phase: "idle", label: null, progress: 0, words: [], silence: 0 };

const TOP_FACTOR    = 1.4;
const BOTTOM_FACTOR = 1.9;
const SIDE_FACTOR   = 1.6;

// Mediapipe Holistic pose landmark indices (BlazePose 33-point layout).
const LEFT_SHOULDER  = 11;
const RIGHT_SHOULDER = 12;
const NOSE           = 0;

// ── Crop the upper-body region out of the source <video> element, into a

function cropUpperBody(videoEl, results, scratchCanvas) {
  const pose = results?.poseLandmarks;
  const hasHand = !!(results?.leftHandLandmarks?.length || results?.rightHandLandmarks?.length);
  if (!pose || pose.length === 0 || !hasHand || !videoEl) return null;

  const leftSh  = pose[LEFT_SHOULDER];
  const rightSh = pose[RIGHT_SHOULDER];
  const nose    = pose[NOSE];
  if (!leftSh || !rightSh || !nose) return null;

  const vis = (lm) => (typeof lm.visibility === "number" ? lm.visibility : 1);
  if (Math.min(vis(leftSh), vis(rightSh), vis(nose)) < 0.5) return null;

  const W = videoEl.videoWidth;
  const H = videoEl.videoHeight;
  if (!W || !H) return null;

  const shoulderMidX = ((leftSh.x + rightSh.x) / 2) * W;
  const shoulderMidY = ((leftSh.y + rightSh.y) / 2) * H;
  const shoulderWidthPx = Math.abs(leftSh.x - rightSh.x) * W;
  if (shoulderWidthPx <= 1) return null;

  const noseYPx = nose.y * H;

  const top    = noseYPx - shoulderWidthPx * TOP_FACTOR;
  const bottom = shoulderMidY + shoulderWidthPx * BOTTOM_FACTOR;
  const left   = shoulderMidX - shoulderWidthPx * SIDE_FACTOR;
  const right  = shoulderMidX + shoulderWidthPx * SIDE_FACTOR;

  const boxW = right - left;
  const boxH = bottom - top;
  const side = Math.max(boxW, boxH);

  const cx = (left + right) / 2;
  const cy = (top + bottom) / 2;
  let sx = cx - side / 2;
  let sy = cy - side / 2;

  sx = Math.max(0, Math.min(sx, W - side));
  sy = Math.max(0, Math.min(sy, H - side));
  const s = Math.min(side, W, H);
  if (s <= 0) return null;

  scratchCanvas.width = CROP_SIZE;
  scratchCanvas.height = CROP_SIZE;
  const ctx = scratchCanvas.getContext("2d");
  ctx.drawImage(videoEl, sx, sy, s, s, 0, 0, CROP_SIZE, CROP_SIZE);
  return scratchCanvas;
}

// ── Hook ─────────────────────────────────────────────────────────────────────
export function useSignRecognition({
  getLatestLandmarks,
  getVideoEl,
  active,
  roomId,
  clientId,
}) {
  const wsRef             = useRef(null);
  const rafRef             = useRef(null);
  const scratchCanvasRef   = useRef(null);
  const lastCaptureTsRef   = useRef(0);
  const inFlightRef        = useRef(false); // back-pressure: don't outrun the backend

  // ── Signer-facing status (private — never broadcast, this device only) ────
  const [signStatus, setSignStatus] = useState(IDLE_STATUS);
  const prevHeldForRef      = useRef(0);
  const lastWordAtRef       = useRef(0);
  const confirmFlashRef     = useRef(null);
  const silenceIntervalRef  = useRef(null);

  const activeRef             = useRef(active);
  const getLatestLandmarksRef = useRef(getLatestLandmarks);
  const getVideoElRef         = useRef(getVideoEl);
  useEffect(() => { activeRef.current = active; }, [active]);
  useEffect(() => { getLatestLandmarksRef.current = getLatestLandmarks; }, [getLatestLandmarks]);
  useEffect(() => { getVideoElRef.current = getVideoEl; }, [getVideoEl]);

  // ── Debug state ────────────────────────────────────────────────────────────
  const debugRef = useRef({
    wsState:      "disconnected",
    framesSent:   0,
    heldFor:      0,
    lastResponse: null,
  });

  // ── WebSocket ─────────────────────────────────────────────────────────────
  const connectWS = useCallback(() => {
    if (wsRef.current?.readyState === WebSocket.OPEN) return;

    const url = `${WS_BASE}/${roomId}?client_id=${clientId}`;
    debug("[sign-ws] connecting to", url);
    const ws = new WebSocket(url);
    ws.binaryType = "arraybuffer";

    ws.onopen = () => {
      debug("[sign-ws] ✓ connected");
      debugRef.current.wsState = "open";
    };

    ws.onmessage = (e) => {
      try {
        const msg = JSON.parse(e.data);
        if (msg.type !== "sign_debug") return;

        debugRef.current.lastResponse = msg;
        debugRef.current.heldFor = msg.held_for ?? 0;
        inFlightRef.current = false; // backend done with the last frame — safe to send another

        if (msg.error) {
          console.warn(`[sign] ✗ backend error: ${msg.error}`);
        } else if (msg.rejected) {
          debug(
            `[sign] ✗ below threshold: best="${msg.best_letter}"`,
            `score=${msg.score} < threshold=${msg.threshold}`
          );
        } else {
          debug(
            `[sign] … holding "${msg.label}"`,
            `score=${msg.score} held_for=${msg.held_for}s`
          );
        }

        // ── Drive the private signer-facing indicator ──────────────────────
        if (msg.error) {
          prevHeldForRef.current = 0;
          setSignStatus((s) => (s.words.length ? s : IDLE_STATUS));
          return;
        }

        if (msg.rejected) {
          prevHeldForRef.current = 0;

          setSignStatus((s) => (s.words.length ? s : IDLE_STATUS));
          return;
        }

        if (typeof msg.held_for === "number") {
          const held     = msg.held_for;
          const wasBelow = prevHeldForRef.current < HOLD_SECONDS;
          prevHeldForRef.current = held;

          if (held < HOLD_SECONDS) {
            setSignStatus((s) => ({
              ...s,
              phase: "holding",
              label: msg.label,
              progress: held / HOLD_SECONDS,
            }));
          } else if (wasBelow) {
            // Just crossed the hold threshold this instant — confirmed.
            lastWordAtRef.current = Date.now();
            setSignStatus((s) => ({
              ...s,
              phase: "confirmed",
              label: msg.label,
              progress: 1,
              words: [...s.words, msg.label],
              silence: 0,
            }));
            clearTimeout(confirmFlashRef.current);
            confirmFlashRef.current = setTimeout(() => {
              setSignStatus((s) => (s.phase === "confirmed" ? { ...s, phase: "queued" } : s));
            }, CONFIRM_FLASH_MS);
          }
          // else: same sign still being held after confirmation — no change.
        }
      } catch {
        // Not JSON — ignore
      }
    };

    ws.onclose = (e) => {
      debug(`[sign-ws] closed (code=${e.code})`);
      wsRef.current = null;
      debugRef.current.wsState = "closed";
    };

    ws.onerror = (err) => {
      console.error("[sign-ws] error — is the backend running?", err);
      debugRef.current.wsState = "error";
      ws.close();
    };

    wsRef.current = ws;
    debugRef.current.wsState = "connecting";
  }, [roomId, clientId]);

  const resetState = useCallback(() => {
    inFlightRef.current = false;
    debugRef.current.heldFor = 0;
  }, []);

  // ── Per-frame processing loop ─────────────────────────────────────────────
  const tick = useCallback(function tick(ts) {
    if (!activeRef.current) return;

    if (ts - lastCaptureTsRef.current >= CAPTURE_INTERVAL_MS) {
      lastCaptureTsRef.current = ts;

      const results = getLatestLandmarksRef.current?.();
      const videoEl = getVideoElRef.current?.();

      const ws = wsRef.current;
      const wsReady = ws && ws.readyState === WebSocket.OPEN;

      if (videoEl && wsReady && !inFlightRef.current) {
        if (!scratchCanvasRef.current) {
          scratchCanvasRef.current = document.createElement("canvas");
        }
        const crop = cropUpperBody(videoEl, results, scratchCanvasRef.current);
        if (crop) {
          crop.toBlob(
            (blob) => {
              if (!blob) return;
              const wsNow = wsRef.current;
              if (!wsNow || wsNow.readyState !== WebSocket.OPEN) return;
              inFlightRef.current = true;
              blob.arrayBuffer().then((buf) => {
                wsNow.send(buf);
                debugRef.current.framesSent++;
              });
            },
            "image/jpeg",
            JPEG_QUALITY
          );
        }
      }
    }

    rafRef.current = requestAnimationFrame(tick);
  }, []);

  useEffect(() => {
    silenceIntervalRef.current = setInterval(() => {
      setSignStatus((s) => {
        if (s.words.length === 0) return s;
        const elapsed = (Date.now() - lastWordAtRef.current) / 1000;
        if (elapsed >= SILENCE_SECONDS) {
          return IDLE_STATUS;
        }
        return { ...s, phase: s.phase === "confirmed" ? s.phase : "queued", silence: elapsed / SILENCE_SECONDS };
      });
    }, 100);
    return () => clearInterval(silenceIntervalRef.current);
  }, []);

  useEffect(() => {
    if (!active) {
      debug("[sign] deactivated — stopping loop and closing WS");
      if (rafRef.current) { cancelAnimationFrame(rafRef.current); rafRef.current = null; }
      wsRef.current?.close();
      wsRef.current = null;
      resetState();
      debugRef.current.wsState = "disconnected";
      prevHeldForRef.current = 0;
      clearTimeout(confirmFlashRef.current);
      setSignStatus(IDLE_STATUS);
      return;
    }

    debug("[sign] activated — connecting WS and starting RAF loop");
    connectWS();
    rafRef.current = requestAnimationFrame(tick);

    return () => {
      if (rafRef.current) { cancelAnimationFrame(rafRef.current); rafRef.current = null; }
      wsRef.current?.close();
      wsRef.current = null;
    };
  }, [active]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => {
      if (!wsRef.current || wsRef.current.readyState === WebSocket.CLOSED) {
        debug("[sign-ws] reconnecting…");
        connectWS();
      }
    }, 3000);
    return () => clearInterval(id);
  }, [active, connectWS]);

  // ── Expose debug state for the SignDebugPanel ─────────────────────────────
  const getDebugInfo = useCallback(
    () => ({ ...debugRef.current, captureFps: CAPTURE_FPS }),
    []
  );

  return { getDebugInfo, signStatus };
}