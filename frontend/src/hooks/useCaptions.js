import { useEffect, useRef, useState, useCallback } from "react";
import { WS_BASE as BASE } from "../config";

const WS_BASE = `${BASE}/ws/caption`;

const SPEAKER_COLORS = [
  "#7eb3f7", "#4dd6c8", "#f7a85e", "#c084fc", "#4dcc8a", "#f472b6",
];
const speakerColorMap = new Map();
let colorIndex = 0;
function getSpeakerColor(clientId) {
  if (!speakerColorMap.has(clientId)) {
    speakerColorMap.set(clientId, SPEAKER_COLORS[colorIndex % SPEAKER_COLORS.length]);
    colorIndex++;
  }
  return speakerColorMap.get(clientId);
}


function stemWord(word) {
  if (word.length > 5 && word.endsWith("ing")) {
    const base = word.slice(0, -3);
    if (base.length >= 2 && base.at(-1) === base.at(-2)) return base.slice(0, -1);
    // dropped-e: making→make (consonant preceded by vowel)
    const vowels = "aeiou";
    if (base.length >= 2 && !vowels.includes(base.at(-1)) && vowels.includes(base.at(-2))) {
      return base + "e";
    }
    return base; 
  }
  // -ed: played→play, stopped→stop
  if (word.length > 4 && word.endsWith("ed")) {
    const base = word.slice(0, -2);
    if (base.length >= 2 && base.at(-1) === base.at(-2)) return base.slice(0, -1);
    const vowels = "aeiou";
    if (base.length >= 2 && !vowels.includes(base.at(-1)) && vowels.includes(base.at(-2))) {
      return base + "e";
    }
    return base;
  }
  // -es / -s: boxes→box, plays→play (only simple suffix, avoid e.g. "is"→"i")
  if (word.length > 3 && word.endsWith("es")) return word.slice(0, -2);
  if (word.length > 3 && word.endsWith("s") && !"aeious".includes(word.at(-2))) return word.slice(0, -1);
  return word;
}

// Stopwords to skip — articles, prepositions, filler that have no sign gloss
const STOPWORDS = new Set([
  "a","an","the","is","are","was","were","be","been","being",
  "i","you","he","she","it","we","they","me","him","her","us","them",
  "my","your","his","its","our","their",
  "of","in","on","at","to","for","with","by","from","as","into",
  "and","or","but","so","yet","nor",
  "that","this","these","those",
  "just","very","quite","also","too","up","out","about",
]);

export function useCaptions(roomId, clientId, isDeaf) {
  const [captions, setCaptions] = useState([]);
  // Avatar word queue: array of { word, id }
  const [avatarQueue, setAvatarQueue] = useState([]);

  const audioCtxRef  = useRef(null);
  const captionWsRef = useRef(null);
  const workletRef   = useRef(null);

  // Keep a ref so the stale-closure handler can always read the live isDeaf value.
  const isDeafRef = useRef(isDeaf);
  useEffect(() => { isDeafRef.current = isDeaf; }, [isDeaf]);

  // Same for clientId: it can change once auth resolves and the stored session
  // is healed, and the handler below must not compare against a stale id or it
  // will stop suppressing the user's own captions.
  const clientIdRef = useRef(clientId);
  useEffect(() => { clientIdRef.current = clientId; }, [clientId]);

  // ── Caption event listener ───────────────────────────────────────────────
  useEffect(() => {
    const handler = (e) => {
      const msg = e.detail;

      if (msg.type === "caption") {
        // Never echo a caption back to the person who produced it — whether
        // it came from their own speech or their own sign.
        if (msg.client_id === clientIdRef.current) return;

        const speakerColor = getSpeakerColor(msg.client_id);
        setCaptions((prev) => {
          const last = prev[prev.length - 1];
          const entry = {
            text:        msg.text,
            clientId:    msg.client_id,
            speakerName: msg.speaker_name || "Unknown",
            color:       speakerColor,
            isSign:      msg.isSign ?? false,  
            ts:          Date.now(),
          };

          if (last && last.clientId === msg.client_id && last.isSign === entry.isSign) {
            return [...prev.slice(0, -1), entry];
          }
          return [...prev.slice(-4), entry];
        });
        return;
      }

      if (msg.type === "caption_delta") {
        if (!isDeafRef.current) return;
        const incoming = (msg.words ?? []);
        if (incoming.length === 0) return;

        // Stem + filter stopwords
        const meaningful = incoming
          .map(stemWord)
          .filter((w) => w.length >= 2 && !STOPWORDS.has(w));

        if (meaningful.length === 0) return;

        const entries = meaningful.map((word) => ({
          word,
          id: `${Date.now()}-${word}-${Math.random().toString(36).slice(2, 5)}`,
        }));

        setAvatarQueue((prev) => [...prev, ...entries]);
      }
    };

    window.addEventListener("caption-event", handler);
    return () => window.removeEventListener("caption-event", handler);
  }, []);

  useEffect(() => {
    const id = setInterval(() => {
      const cutoff = Date.now() - 6000;
      setCaptions((prev) => prev.filter((c) => c.ts > cutoff));
    }, 1000);
    return () => clearInterval(id);
  }, []);

  const consumeAvatarWord = useCallback(() => {
    setAvatarQueue((prev) => prev.slice(1));
  }, []);

  // Clear everything on session end
  const clearAvatarQueue = useCallback(() => {
    setAvatarQueue([]);
  }, []);

  const startStreaming = useCallback(async (micStream) => {
    if (isDeaf) return;

    if (captionWsRef.current) {
      captionWsRef.current.close();
      captionWsRef.current = null;
    }

    const ws = new WebSocket(`${WS_BASE}/${roomId}?client_id=${clientId}`);
    captionWsRef.current = ws;

    await new Promise((res, rej) => {
      ws.onopen = res;
      ws.onerror = rej;
    });

    if (audioCtxRef.current) {
      audioCtxRef.current.close();
      audioCtxRef.current = null;
    }

    const ctx = new AudioContext();
    audioCtxRef.current = ctx;

    await ctx.audioWorklet.addModule("/audio-processor.js");

    const source = ctx.createMediaStreamSource(micStream);
    const worklet = new AudioWorkletNode(ctx, "pcm-processor");
    workletRef.current = worklet;

    worklet.port.onmessage = (event) => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(event.data);
      }
    };

    source.connect(worklet);
  }, [roomId, clientId, isDeaf]);

  const stopStreaming = useCallback(() => {
    workletRef.current?.disconnect();
    workletRef.current = null;
    audioCtxRef.current?.close();
    audioCtxRef.current = null;
    captionWsRef.current?.close();
    captionWsRef.current = null;
  }, []);

  return {
    captions,
    avatarQueue,
    consumeAvatarWord,
    clearAvatarQueue,
    startStreaming,
    stopStreaming,
  };
}