// src/components/SignLandmarkOverlay.jsx

import { useRef } from "react";
import { useSignLandmarks } from "../hooks/useSignLandmarks";
import "./SignLandmarkOverlay.css";

export function SignLandmarkOverlay({ videoRef, active, onResults }) {
  const canvasRef = useRef(null);

  const { ready, error } = useSignLandmarks({
    videoRef,
    canvasRef,
    active,
    onResults,   // called each frame with raw MediaPipe results
  });

  if (!active) return null;

  return (
    <>
      {/* Skeleton overlay canvas — must be absolute over the video */}
      <canvas
        ref={canvasRef}
        className="landmark-canvas"
        aria-hidden="true"
      />

      {/* Status badge — top-right corner of the tile */}
      {!ready && !error && (
        <div className="landmark-badge landmark-badge-loading" title="Loading landmark detector…">
          <span className="landmark-spinner" />
          <span>Landmarks loading</span>
        </div>
      )}

      {error && (
        <div className="landmark-badge landmark-badge-error" title={error}>
          <IconWarn />
          <span>Landmarks unavailable</span>
        </div>
      )}

      {ready && (
        <div className="landmark-badge landmark-badge-live" title="MediaPipe Holistic — live landmark extraction">
          <span className="landmark-dot" />
          <span>Landmarks live</span>
        </div>
      )}
    </>
  );
}

function IconWarn() {
  return (
    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"
      strokeLinecap="round" strokeLinejoin="round">
      <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
      <line x1="12" y1="9" x2="12" y2="13" />
      <line x1="12" y1="17" x2="12.01" y2="17" />
    </svg>
  );
}
