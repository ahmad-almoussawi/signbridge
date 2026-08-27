// src/hooks/useSignLandmarks.js

import { useEffect, useRef, useState, useCallback } from "react";

const MP_CDN = "https://cdn.jsdelivr.net/npm/@mediapipe/holistic@0.5.1675471629";
const MP_UTILS_CDN = "https://cdn.jsdelivr.net/npm/@mediapipe/drawing_utils@0.3.1675466124";

const INFERENCE_FPS = 20;
const INFERENCE_INTERVAL_MS = 1000 / INFERENCE_FPS;

const COLOR = {
  pose:       "rgba(204,107,58,0.85)",   // --signal (orange)
  poseConnector: "rgba(204,107,58,0.35)",
  hand:       "rgba(126,179,247,0.9)",   // blue accent
  handConnector: "rgba(126,179,247,0.4)",
  face:       "rgba(77,214,200,0.35)",   // teal accent (subtle — don't distract)
};

// ── Script loader (idempotent) ────────────────────────────────────────────────
function loadScript(src) {
  return new Promise((resolve, reject) => {
    if (document.querySelector(`script[src="${src}"]`)) { resolve(); return; }
    const s = document.createElement("script");
    s.src = src; s.crossOrigin = "anonymous";
    s.onload = resolve; s.onerror = reject;
    document.head.appendChild(s);
  });
}

let scriptsLoaded = false;
let scriptsLoading = null;

async function ensureScripts() {
  if (scriptsLoaded) return;
  if (scriptsLoading) return scriptsLoading;
  scriptsLoading = (async () => {
    await loadScript(`${MP_UTILS_CDN}/drawing_utils.js`);
    await loadScript(`${MP_CDN}/holistic.js`);
    scriptsLoaded = true;
  })();
  return scriptsLoading;
}

// ── Main hook ─────────────────────────────────────────────────────────────────
export function useSignLandmarks({
  videoRef,     
  canvasRef,  
  active,      
  onResults,    
}) {
  const holisticRef     = useRef(null);
  const rafRef          = useRef(null);
  const lastInferenceTs = useRef(0);
  const offscreenRef    = useRef(null);  // scratch canvas for pixel reads
  const resultsRef      = useRef(null);  // latest landmark sets (for future recogniser)

  const [ready,  setReady]  = useState(false);
  const [error,  setError]  = useState(null);
  const onResultsRef = useRef(onResults);
  useEffect(() => { onResultsRef.current = onResults; }, [onResults]);

  // ── Draw results onto the visible overlay canvas ──────────────────────────
  const drawResults = useCallback((results, canvas) => {
    const ctx = canvas.getContext("2d");
    const w   = canvas.width;
    const h   = canvas.height;

    ctx.clearRect(0, 0, w, h);

    if (!window.drawConnectors || !window.drawLandmarks) return;

    // Pose skeleton — body silhouette, high-contrast orange
    if (results.poseLandmarks) {
      window.drawConnectors(
        ctx, results.poseLandmarks,
        window.POSE_CONNECTIONS,
        { color: COLOR.poseConnector, lineWidth: 2 }
      );
      window.drawLandmarks(
        ctx, results.poseLandmarks,
        { color: COLOR.pose, fillColor: "rgba(204,107,58,0.25)", lineWidth: 1, radius: 3 }
      );
    }

    // Left hand — blue
    if (results.leftHandLandmarks) {
      window.drawConnectors(
        ctx, results.leftHandLandmarks,
        window.HAND_CONNECTIONS,
        { color: COLOR.handConnector, lineWidth: 2 }
      );
      window.drawLandmarks(
        ctx, results.leftHandLandmarks,
        { color: COLOR.hand, fillColor: "rgba(126,179,247,0.25)", lineWidth: 1, radius: 3.5 }
      );
    }

    // Right hand — same blue (mirrored video, so left/right flip in display)
    if (results.rightHandLandmarks) {
      window.drawConnectors(
        ctx, results.rightHandLandmarks,
        window.HAND_CONNECTIONS,
        { color: COLOR.handConnector, lineWidth: 2 }
      );
      window.drawLandmarks(
        ctx, results.rightHandLandmarks,
        { color: COLOR.hand, fillColor: "rgba(126,179,247,0.25)", lineWidth: 1, radius: 3.5 }
      );
    }

    // Face mesh — very subtle teal dots, enough to orient but not distracting
    if (results.faceLandmarks && results.faceLandmarks.length > 0) {
      // Draw only face oval subset to keep it light
      const FACE_OVAL = window.FACEMESH_FACE_OVAL;
      if (FACE_OVAL) {
        window.drawConnectors(
          ctx, results.faceLandmarks,
          FACE_OVAL,
          { color: COLOR.face, lineWidth: 1 }
        );
      }
    }
  }, []);

  // ── rAF loop ──────────────────────────────────────────────────────────────
  const startLoop = useCallback(() => {
    const holistic = holisticRef.current;
    const video    = videoRef.current;
    const canvas   = canvasRef.current;
    if (!holistic || !video || !canvas) return;

    const tick = async (ts) => {
      if (!holisticRef.current) return;   

      if (ts - lastInferenceTs.current >= INFERENCE_INTERVAL_MS) {
        lastInferenceTs.current = ts;

        if (video.readyState >= 2 && video.videoWidth > 0) {
          // Resize overlay canvas to match video each frame (handles resize events)
          if (canvas.width  !== video.videoWidth)  canvas.width  = video.videoWidth;
          if (canvas.height !== video.videoHeight) canvas.height = video.videoHeight;

          if (!offscreenRef.current) {
            offscreenRef.current = document.createElement("canvas");
          }
          const off = offscreenRef.current;
          if (off.width !== video.videoWidth || off.height !== video.videoHeight) {
            off.width  = video.videoWidth;
            off.height = video.videoHeight;
          }

          off.getContext("2d").drawImage(video, 0, 0);

          try {
            await holistic.send({ image: off });
          } catch {
            // Frame dropped by MediaPipe — continue with the next one.
          }
        }
      }

      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);
  }, [videoRef, canvasRef]);

  const stopLoop = useCallback(() => {
    if (rafRef.current) { cancelAnimationFrame(rafRef.current); rafRef.current = null; }
  }, []);

  // ── Init / teardown ───────────────────────────────────────────────────────
  useEffect(() => {
    if (!active) {
      stopLoop();
      // Clear the overlay canvas when deactivated
      const canvas = canvasRef.current;
      if (canvas) canvas.getContext("2d").clearRect(0, 0, canvas.width, canvas.height);
      return;
    }

    let cancelled = false;

    (async () => {
      try {
        await ensureScripts();
        if (cancelled) return;

        const holistic = new window.Holistic({
          locateFile: (file) => `${MP_CDN}/${file}`,
        });

        holistic.setOptions({
          modelComplexity:        1,      // 0=lite, 1=full, 2=heavy 
          smoothLandmarks:        true,   
          enableSegmentation:     false,  
          smoothSegmentation:     false,
          refineFaceLandmarks:    false,  
          minDetectionConfidence: 0.55,
          minTrackingConfidence:  0.55,
        });

        holistic.onResults((results) => {
          if (cancelled) return;
          resultsRef.current = results;
          const canvas = canvasRef.current;
          if (canvas) drawResults(results, canvas);
          // Fire the recognition pipeline callback
          onResultsRef.current?.(results);
        });

        await holistic.initialize();
        if (cancelled) { holistic.close(); return; }

        holisticRef.current = holistic;
        setReady(true);
        setError(null);
        startLoop();
      } catch (err) {
        if (!cancelled) {
          console.error("[useSignLandmarks] init error:", err);
          setError("Could not load landmark detector. Check your connection.");
        }
      }
    })();

    return () => {
      cancelled = true;
      stopLoop();
      if (holisticRef.current) {
        holisticRef.current.close();
        holisticRef.current = null;
      }
      setReady(false);
    };
  }, [active, canvasRef, drawResults, startLoop, stopLoop]);

  const getLatestLandmarks = useCallback(() => resultsRef.current, []);

  return { ready, error, getLatestLandmarks };
}
