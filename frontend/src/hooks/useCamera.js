import { useEffect, useRef, useState, useCallback } from "react";

const RETRY_DELAY_MS = 300;

async function tryGetUserMedia(constraints) {
  return navigator.mediaDevices.getUserMedia(constraints);
}

export function useCamera() {
  const streamRef  = useRef(null);
  const [stream, setStream]     = useState(null);
  const [devices, setDevices]   = useState([]);
  const [deviceId, setDeviceId] = useState(null);
  const [error, setError]       = useState(null);

  const loadDevices = useCallback(async () => {
    try {
      const all = await navigator.mediaDevices.enumerateDevices();
      setDevices(all.filter(d => d.kind === "videoinput"));
    } catch {
      // Device enumeration blocked — keep the existing list.
    }
  }, []);

  const killCurrentStream = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(t => t.stop());
      streamRef.current = null;
    }
  }, []);

  const applyStream = useCallback(async (s) => {
    streamRef.current = s;
    setStream(s);
    setError(null);
    await loadDevices();
  }, [loadDevices]);

  const startStream = useCallback(async (id) => {
    killCurrentStream();

    // ── Attempt 1: exact device (if id provided) ──────────────────────────
    if (id) {
      try {
        const s = await tryGetUserMedia({
          video: { deviceId: { exact: id } },
          audio: true,
        });
        return await applyStream(s);
      } catch (err) {
        if (err.name !== "NotReadableError" && err.name !== "OverconstrainedError") {
          // Unexpected error — fall through to other attempts
          console.warn("camera attempt 1 failed:", err);
        } else {
          // Device is locked — wait briefly then retry once before giving up on exact id
          await new Promise(r => setTimeout(r, RETRY_DELAY_MS));
          try {
            const s = await tryGetUserMedia({
              video: { deviceId: { exact: id } },
              audio: true,
            });
            return await applyStream(s);
          } catch {
            // Still locked — fall through to any-device fallback
          }
        }
      }
    }

    // ── Attempt 2: any available video device ─────────────────────────────
    try {
      const s = await tryGetUserMedia({ video: true, audio: true });
      return await applyStream(s);
    } catch (err) {
      console.warn("camera attempt 2 (any video) failed:", err);
    }

    // ── Attempt 3: audio only — keep mic working even if cam is dead ──────
    try {
      const s = await tryGetUserMedia({ video: false, audio: true });
      await applyStream(s);
      setError("Camera unavailable — using audio only.");
      return;
    } catch (err) {
      console.warn("camera attempt 3 (audio only) failed:", err);
    }

    // ── All attempts failed ───────────────────────────────────────────────
    setError("Could not access camera or microphone.");
    setStream(null);
  }, [killCurrentStream, applyStream]);

  useEffect(() => {
    // Acquiring the camera is exactly the external-system sync that effects
    // exist for; state is set from the async getUserMedia result, not during
    // render.
    startStream(null);
    return () => killCurrentStream();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mount/unmount only
  }, []);

  const selectDevice = useCallback((id) => {
    setDeviceId(id);
    startStream(id);
  }, [startStream]);

  // Disable video tracks (keeps audio alive)
  const stopVideo = useCallback(() => {
    streamRef.current?.getVideoTracks().forEach(t => { t.enabled = false; });
  }, []);

  // Re-enable, or restart stream if there are no video tracks
  const restartVideo = useCallback(() => {
    const vTracks = streamRef.current?.getVideoTracks() ?? [];
    if (vTracks.length > 0) {
      vTracks.forEach(t => { t.enabled = true; });
    } else {
      startStream(deviceId);
    }
  }, [deviceId, startStream]);

  return { stream, devices, deviceId, selectDevice, stopVideo, restartVideo, error };
}