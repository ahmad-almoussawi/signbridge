// src/config.js
const HOST = import.meta.env.VITE_API_HOST || "localhost:8000";

const isLocal = HOST.startsWith("localhost") || HOST.startsWith("127.0.0.1");

export const API_BASE = `${isLocal ? "http" : "https"}://${HOST}`;
export const WS_BASE   = `${isLocal ? "ws" : "wss"}://${HOST}`;