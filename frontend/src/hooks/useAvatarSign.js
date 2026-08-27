// src/hooks/useAvatarSign.js

import { useEffect, useCallback, useState } from "react";

const MAX_QUEUE = 6;  

export function useAvatarSign(isDeaf) {
  const [signQueue, setSignQueue] = useState([]);

  useEffect(() => {
    if (!isDeaf) return;

    const handler = ({ detail }) => {
      if (!detail?.word || !detail?.frames?.length) return;

      const entry = {
        word:   detail.word,
        frames: detail.frames,   
        id:     `${Date.now()}-${detail.word}-${Math.random().toString(36).slice(2, 5)}`,
      };

      setSignQueue((prev) => {
        const next = [...prev, entry];
        return next.length > MAX_QUEUE ? next.slice(next.length - MAX_QUEUE) : next;
      });
    };

    window.addEventListener("avatar-sign", handler);
    return () => window.removeEventListener("avatar-sign", handler);
  }, [isDeaf]);

  const consumeSign = useCallback(() => {
    setSignQueue((prev) => prev.slice(1));
  }, []);

  const clearSignQueue = useCallback(() => {
    setSignQueue([]);
  }, []);

  return { signQueue, consumeSign, clearSignQueue };
}
