// src/hooks/useTTS.js

import { useEffect, useRef, useCallback } from "react";

const MAX_QUEUE = 4; 

export function useTTS(isDeaf) {
  const ctxRef     = useRef(null);   
  const queueRef   = useRef([]);    
  const playingRef = useRef(false); 

  const getCtx = useCallback(() => {
    if (!ctxRef.current || ctxRef.current.state === "closed") {
      ctxRef.current = new (window.AudioContext || window.webkitAudioContext)();
    }
    return ctxRef.current;
  }, []);

  // ── Sequential queue drain ────────────────────────────────────────────────
  const playNext = useCallback(async function playNext() {
    if (playingRef.current || queueRef.current.length === 0) return;

    const b64 = queueRef.current.shift();
    playingRef.current = true;

    try {
      const ctx = getCtx();

      // Resume context if it was suspended by the browser's autoplay policy.
      if (ctx.state === "suspended") {
        await ctx.resume();
      }

      // Decode base64 → raw bytes → ArrayBuffer
      const raw  = atob(b64);
      const ab   = new ArrayBuffer(raw.length);
      const view = new Uint8Array(ab);
      for (let i = 0; i < raw.length; i++) view[i] = raw.charCodeAt(i);

      // Decode MP3 → PCM AudioBuffer (handled by the browser's native decoder)
      const audioBuffer = await ctx.decodeAudioData(ab);

      const source = ctx.createBufferSource();
      source.buffer = audioBuffer;
      source.connect(ctx.destination);

      source.onended = () => {
        playingRef.current = false;
        playNext();  
      };

      source.start();
    } catch (err) {
      console.warn("[tts] playback error:", err);
      playingRef.current = false;
      playNext();
    }
  }, [getCtx]);

  useEffect(() => {
    if (isDeaf) return;   // hearing users only

    const handler = ({ detail }) => {
      if (!detail?.audio) return;


      if (queueRef.current.length >= MAX_QUEUE) {
        queueRef.current.shift();
      }

      queueRef.current.push(detail.audio);
      playNext();
    };

    window.addEventListener("tts-audio", handler);
    return () => window.removeEventListener("tts-audio", handler);
  }, [isDeaf, playNext]);

  useEffect(() => {
    if (isDeaf) return;

    const unlock = () => {
      const ctx = getCtx();
      if (ctx.state === "suspended") {
        ctx.resume().catch(() => {});
      }
      document.removeEventListener("click",   unlock, true);
      document.removeEventListener("keydown", unlock, true);
    };

    document.addEventListener("click",   unlock, true);
    document.addEventListener("keydown", unlock, true);

    return () => {
      document.removeEventListener("click",   unlock, true);
      document.removeEventListener("keydown", unlock, true);
    };
  }, [isDeaf, getCtx]);

  // ── Cleanup ───────────────────────────────────────────────────────────────
  useEffect(() => {
    return () => {
      ctxRef.current?.close();
      ctxRef.current  = null;
      queueRef.current  = [];
      playingRef.current = false;
    };
  }, []);

  const unlockAudio = useCallback(() => {
    const ctx = getCtx();
    if (ctx.state === "suspended") {
      ctx.resume().catch(() => {});
    }
  }, [getCtx]);

  return { unlockAudio };
}
