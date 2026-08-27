import torch
import torch.nn as nn
import torchvision
from PIL import Image
from fastapi import FastAPI, WebSocket, WebSocketDisconnect, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from typing import Dict
import json
import uuid
import random
import string
from faster_whisper import WhisperModel
import numpy as np
import asyncio
from concurrent.futures import ThreadPoolExecutor
import re
from difflib import SequenceMatcher
import os
import glob
from pathlib import Path
import io
import base64
import edge_tts
import time
import logging

logging.basicConfig(
    level=os.getenv("LOG_LEVEL", "INFO").upper(),
    format="%(asctime)s %(levelname)-8s %(name)s: %(message)s",
)
log = logging.getLogger("signbridge")

app = FastAPI(title="SignBridge Backend")

ALLOWED_ORIGINS = [
    origin.strip()
    for origin in os.getenv("ALLOWED_ORIGINS", "http://localhost:5173").split(",")
    if origin.strip()
]

app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

SAMPLE_RATE    = 16000
STRIDE_SAMPLES = SAMPLE_RATE // 2   
_sign_executor  = ThreadPoolExecutor(max_workers=4)

# ── Whisper ───────────────────────────────────────────────────────────────────
_whisper_device = "cuda" if torch.cuda.is_available() else "cpu"

_whisper_model = WhisperModel(
    "distil-large-v3",
    device=_whisper_device,
    compute_type="float32",
    **({"device_index": 0} if _whisper_device == "cuda" else {})
)

_thread_pool = ThreadPoolExecutor(max_workers=2)


def _stem_word_py(word: str) -> str:
    """
    Mirror of the JS stemWord() in useCaptions.js.
    Strips common inflections so 'playing' → 'play', 'boxes' → 'box', etc.
    Used when looking up NPY keypoint files for speech caption words.
    """
    vowels = "aeiou"
    if len(word) > 5 and word.endswith("ing"):
        base = word[:-3]
        if len(base) >= 2 and base[-1] == base[-2]:
            return base[:-1]
        if len(base) >= 2 and base[-1] not in vowels and base[-2] in vowels:
            return base + "e"
        return base
    if len(word) > 4 and word.endswith("ed"):
        base = word[:-2]
        if len(base) >= 2 and base[-1] == base[-2]:
            return base[:-1]
        if len(base) >= 2 and base[-1] not in vowels and base[-2] in vowels:
            return base + "e"
        return base
    if len(word) > 3 and word.endswith("es"):
        return word[:-2]
    if len(word) > 3 and word.endswith("s") and word[-2] not in "aeious":
        return word[:-1]
    return word



_CONTRACTIONS: dict[str, list[str]] = {
    "i'm": ["i", "am"],
    "i've": ["i", "have"],
    "i'd": ["i", "would"],
    "i'll": ["i", "will"],
    "you're": ["you", "are"],
    "you've": ["you", "have"],
    "you'd": ["you", "would"],
    "you'll": ["you", "will"],
    "he's": ["he", "is"],
    "he'd": ["he", "would"],
    "he'll": ["he", "will"],
    "she's": ["she", "is"],
    "she'd": ["she", "would"],
    "she'll": ["she", "will"],
    "it's": ["it", "is"],
    "it'd": ["it", "would"],
    "it'll": ["it", "will"],
    "we're": ["we", "are"],
    "we've": ["we", "have"],
    "we'd": ["we", "would"],
    "we'll": ["we", "will"],
    "they're": ["they", "are"],
    "they've": ["they", "have"],
    "they'd": ["they", "would"],
    "they'll": ["they", "will"],
    "that's": ["that", "is"],
    "that'll": ["that", "will"],
    "there's": ["there", "is"],
    "there'll": ["there", "will"],
    "what's": ["what", "is"],
    "who's": ["who", "is"],
    "let's": ["let", "us"],
    "don't": ["do", "not"],
    "doesn't": ["does", "not"],
    "didn't": ["did", "not"],
    "can't": ["can", "not"],
    "won't": ["will", "not"],
    "wouldn't": ["would", "not"],
    "shouldn't": ["should", "not"],
    "couldn't": ["could", "not"],
    "isn't": ["is", "not"],
    "aren't": ["are", "not"],
    "wasn't": ["was", "not"],
    "weren't": ["were", "not"],
    "haven't": ["have", "not"],
    "hasn't": ["has", "not"],
    "hadn't": ["had", "not"],
}


def _clean_words(text: str) -> list[str]:
    """
    Lowercase, strip punctuation/symbols (but keep apostrophes so contractions
    stay intact), split into words, then expand any contraction into its full
    words. Returns list of clean words (may be empty).
    """
    cleaned = re.sub(r"[^a-zA-Z'\s]", " ", text)
    cleaned = re.sub(r"\s+", " ", cleaned).strip().lower()
    raw_words = [w.strip("'") for w in cleaned.split(" ") if w.strip("'")]

    words: list[str] = []
    for w in raw_words:
        words.extend(_CONTRACTIONS.get(w, [w]))
    return words


def _transcribe_in_worker(audio_bytes: bytes) -> str:
    audio = np.frombuffer(audio_bytes, dtype=np.float32)
    segments, _ = _whisper_model.transcribe(
        audio,
        language="en",
        beam_size=1,
        vad_filter=False,
        condition_on_previous_text=False,
    )
    return " ".join(s.text for s in segments).strip()


def generate_room_code():
    return "".join(random.choices(string.ascii_uppercase + string.digits, k=6))


# ── Room ──────────────────────────────────────────────────────────────────────

class Room:
    def __init__(self, room_id: str, host_id: str):
        self.room_id = room_id
        self.host_id = host_id
        self.connections: Dict[str, dict] = {}
        self.session_active: bool = False

    def get_users_list(self):
        return [
            {
                "client_id": v["client_id"],
                "name": v["name"],
                "role": v["role"],
                "is_deaf": v["is_deaf"],
            }
            for v in self.connections.values()
        ]

    async def broadcast(self, message: dict, exclude: str = None):
        data = json.dumps(message)
        dead = []
        for cid, conn in self.connections.items():
            if cid != exclude:
                try:
                    await conn["ws"].send_text(data)
                except Exception:
                    dead.append(cid)
        for cid in dead:
            self.connections.pop(cid, None)

    async def send_to(self, client_id: str, message: dict):
        conn = self.connections.get(client_id)
        if conn:
            try:
                await conn["ws"].send_text(json.dumps(message))
            except Exception:
                self.connections.pop(client_id, None)


rooms: Dict[str, Room] = {}


TTS_VOICE = "en-US-AriaNeural"
TTS_RATE  = "+5%"
_tts_cache: dict[str, str] = {}


async def _generate_tts(word: str) -> str | None:
    """
    Produce base64-encoded MP3 audio for *word* using Microsoft Neural TTS.

    """
    key = word.strip().lower()
    if key in _tts_cache:
        return _tts_cache[key]

    try:
        communicate = edge_tts.Communicate(word, TTS_VOICE, rate=TTS_RATE)
        buf = io.BytesIO()
        async for chunk in communicate.stream():
            if chunk["type"] == "audio":
                buf.write(chunk["data"])
        audio_bytes = buf.getvalue()
        if not audio_bytes:
            log.warning("[tts] edge-tts returned empty audio for %r", word)
            return None
        b64 = base64.b64encode(audio_bytes).decode()
        _tts_cache[key] = b64
        log.debug("[tts] generated audio for %r (%s bytes MP3, %s chars b64)",
                  word, f"{len(audio_bytes):,}", f"{len(b64):,}")
        return b64
    except Exception as exc:
        log.exception("[tts] generation failed for %r: %s", word, exc)
        return None


async def _broadcast_tts(room: Room, word: str, b64: str) -> None:

    msg = json.dumps({"type": "tts_audio", "word": word, "audio": b64})
    dead = []
    for cid, conn in room.connections.items():
        if conn.get("is_deaf", False):
            continue   # never send TTS to deaf participants
        try:
            await conn["ws"].send_text(msg)
        except Exception:
            dead.append(cid)
    for cid in dead:
        room.connections.pop(cid, None)
    hearing_count = sum(1 for c in room.connections.values() if not c.get("is_deaf"))
    log.debug("[tts] sent %r audio to %d hearing participant(s)", word, hearing_count)


# ── REST ──────────────────────────────────────────────────────────────────────

@app.post("/rooms/create")
def create_room(host_id: str):
    room_id = generate_room_code()
    while room_id in rooms:
        room_id = generate_room_code()
    rooms[room_id] = Room(room_id=room_id, host_id=host_id)
    return {"room_id": room_id}


@app.get("/rooms/{room_id}")
def check_room(room_id: str):
    room = rooms.get(room_id.upper())
    if not room:
        return {"exists": False}
    return {
        "exists": True,
        "session_active": room.session_active,
        "participant_count": len(room.connections),
    }


# ── Room WebSocket ─────────────────────────────────────────────────────────────

@app.websocket("/ws/room/{room_id}")
async def room_ws(
    websocket: WebSocket,
    room_id: str,
    name: str = "Anonymous",
    is_deaf: bool = False,
    client_id: str = None,
):
    room_id = room_id.upper()
    room = rooms.get(room_id)
    if not room:
        await websocket.close(code=4004)
        return

    if not client_id:
        client_id = str(uuid.uuid4())

    role = "host" if (client_id == room.host_id or len(room.connections) == 0) else "guest"

    await websocket.accept()
    room.connections[client_id] = {
        "ws": websocket,
        "role": role,
        "name": name,
        "is_deaf": is_deaf,
        "client_id": client_id,
    }

    await room.broadcast({
        "type": "user_joined",
        "client_id": client_id,
        "name": name,
        "role": role,
        "is_deaf": is_deaf,
        "users": room.get_users_list(),
    })

    if room.session_active:
        await websocket.send_text(json.dumps({"type": "session_start"}))
    else:
        state = "ready" if role == "host" else "waiting"
        await websocket.send_text(json.dumps({"type": state}))

    try:
        while True:
            raw = await websocket.receive_text()
            msg = json.loads(raw)

            if msg.get("type") == "start_session" and role == "host":
                room.session_active = True
                await room.broadcast({"type": "session_start"})

            elif msg.get("type") == "end_session" and role == "host":
                room.session_active = False
                await room.broadcast({"type": "session_end"})

            elif msg.get("type") == "message":
                await room.broadcast({
                    "type": "message",
                    "from": name,
                    "client_id": client_id,
                    "role": role,
                    "text": msg.get("text", ""),
                })

            elif msg.get("type") == "update_deaf":
                new_deaf = bool(msg.get("is_deaf", False))
                if client_id in room.connections:
                    room.connections[client_id]["is_deaf"] = new_deaf
                await room.broadcast({
                    "type": "user_updated",
                    "client_id": client_id,
                    "users": room.get_users_list(),
                })

            elif msg.get("type") == "webrtc_offer":
                await room.send_to(msg["target"], {
                    "type": "webrtc_offer",
                    "offer": msg["offer"],
                    "from": client_id,
                })

            elif msg.get("type") == "webrtc_answer":
                await room.send_to(msg["target"], {
                    "type": "webrtc_answer",
                    "answer": msg["answer"],
                    "from": client_id,
                })

            elif msg.get("type") == "webrtc_ice":
                await room.send_to(msg["target"], {
                    "type": "webrtc_ice",
                    "candidate": msg["candidate"],
                    "from": client_id,
                })

    except WebSocketDisconnect:
        room.connections.pop(client_id, None)
        if len(room.connections) == 0:
            rooms.pop(room_id, None)
        else:
            await room.broadcast({
                "type": "user_left",
                "client_id": client_id,
                "name": name,
                "role": role,
                "users": room.get_users_list(),
            })


# ── Caption WebSocket ──────────────────────────────────────────────────────────

@app.websocket("/ws/caption/{room_id}")
async def caption_ws(websocket: WebSocket, room_id: str, client_id: str = None):
    room_id = room_id.upper()
    room = rooms.get(room_id)
    if not room:
        await websocket.close(code=4004)
        return

    await websocket.accept()

    def get_speaker_name():
        conn = room.connections.get(client_id)
        return conn["name"] if conn else "Unknown"

    # Rolling audio buffer — 6 seconds max
    MAX_ROLL = SAMPLE_RATE * 6
    rolling  = np.zeros(MAX_ROLL, dtype=np.float32)
    roll_end = 0
    accumulated = 0
    is_transcribing = False
    latest_audio: dict | None = None


    STABLE_TAIL_WORDS    = 2
    FLUSH_SILENCE_SECONDS = 1.0

    sent_words: list[str] = []      
    latest_new_words: list[str] = [] 
    flush_task: asyncio.Task | None = None

    loop = asyncio.get_running_loop()

    def _align_delta(old_words: list[str], new_words: list[str]) -> list[str]:
        """Find the longest run old_words/new_words still share, wherever it
        falls (handles both normal growth and a rolling-buffer window shift),
        and return only what comes after it — i.e. the genuinely new words."""
        matcher = SequenceMatcher(None, old_words, new_words, autojunk=False)
        match   = matcher.find_longest_match(0, len(old_words), 0, len(new_words))
        return new_words[match.b + match.size:] if match.size else new_words

    async def _emit_delta(delta: list[str], sname: str) -> None:
        await room.broadcast({
            "type":         "caption_delta",
            "words":        delta,
            "client_id":    client_id,
            "speaker_name": sname,
        })

        async def _avatar_for_caption(words: list[str] = list(delta)) -> None:
            for word in words:
                frames = _load_npy_for_word(word)
                if frames is None:
                    frames = _load_npy_for_word(_stem_word_py(word))
                if frames is None:
                    continue
                msg = json.dumps({
                    "type":   "avatar_sign",
                    "word":   word,
                    "frames": frames.tolist(),
                })
                dead: list[str] = []
                for cid, conn in room.connections.items():
                    if not conn.get("is_deaf", False):
                        continue   # only deaf participants see the avatar
                    if cid == client_id:
                        continue   # speaker is hearing — no echo
                    try:
                        await conn["ws"].send_text(msg)
                        log.debug("[avatar] speech→sign %r to deaf %r", word, cid)
                    except Exception:
                        dead.append(cid)
                for cid in dead:
                    room.connections.pop(cid, None)

        asyncio.create_task(_avatar_for_caption())

    async def _flush_after_silence(sname: str) -> None:
        nonlocal sent_words
        try:
            await asyncio.sleep(FLUSH_SILENCE_SECONDS)
        except asyncio.CancelledError:
            return
        # You've paused — the tail we were holding back is as final as it's
        # going to get, so release it now instead of it never being shown.
        delta = _align_delta(sent_words, latest_new_words)
        if not delta:
            return
        sent_words = latest_new_words[-40:]
        await _emit_delta(delta, sname)

    def _schedule_flush(sname: str) -> None:
        nonlocal flush_task
        if flush_task and not flush_task.done():
            flush_task.cancel()
        flush_task = asyncio.create_task(_flush_after_silence(sname))

    async def run_and_broadcast():
        nonlocal is_transcribing, latest_audio, sent_words, latest_new_words

        while latest_audio is not None:
            job = latest_audio
            latest_audio = None

            try:
                transcript = await loop.run_in_executor(
                    _thread_pool, _transcribe_in_worker, job["ab"]
                )
            except Exception:
                is_transcribing = False
                return

            if not transcript.strip():
                continue

            await room.broadcast({
                "type": "caption",
                "text": transcript,
                "client_id": client_id,
                "speaker_name": job["sname"],
                "is_final": False,
            })

            new_words = _clean_words(transcript)
            if not new_words:
                continue

            latest_new_words = new_words

            stable = new_words[:-STABLE_TAIL_WORDS] if len(new_words) > STABLE_TAIL_WORDS else []

            delta = _align_delta(sent_words, stable)

            if delta:
                sent_words = stable[-40:]
                await _emit_delta(delta, job["sname"])

            _schedule_flush(job["sname"])

        is_transcribing = False

    try:
        while True:
            raw_bytes = await websocket.receive_bytes()
            chunk = np.frombuffer(raw_bytes, dtype=np.int16).astype(np.float32)
            chunk /= 32768.0

            if np.abs(chunk).mean() < 0.01:
                continue

            n = len(chunk)

            if roll_end + n > MAX_ROLL:
                keep = MAX_ROLL - n
                rolling[:keep] = rolling[roll_end - keep:roll_end]
                roll_end = keep

            rolling[roll_end:roll_end + n] = chunk
            roll_end += n
            accumulated += n

            if accumulated >= STRIDE_SAMPLES:
                accumulated = 0
                latest_audio = {
                    "ab":       rolling[:roll_end].tobytes(),
                    "sname":    get_speaker_name(),
                    "roll_end": roll_end,
                }
                if not is_transcribing:
                    is_transcribing = True
                    asyncio.create_task(run_and_broadcast())

    except Exception:
        pass
    finally:
        if flush_task and not flush_task.done():
            flush_task.cancel()

@app.get("/health")
def health():
    return {
        "status": "ok",
        "active_rooms": len(rooms),
        "rooms": {
            rid: {
                "session_active": r.session_active,
                "participants": len(r.connections),
            }
            for rid, r in rooms.items()
        },
    }


@app.get("/keypoints")
def list_keypoints():
    """Return all available sign word labels."""
    return {"words": sorted(_label_to_npy_path.keys())}


@app.get("/keypoints/{word}")
def get_keypoint_frames(word: str):
    """
    Return raw (T, 225) landmark frames for *word* as JSON.
    Tries the literal word first, then the stemmed form.
    """
    frames = _load_npy_for_word(word)
    if frames is None:
        frames = _load_npy_for_word(_stem_word_py(word))
    if frames is None:
        raise HTTPException(status_code=404, detail=f"No keypoints found for '{word}'")
    return {
        "word":   word,
        "frames": frames.tolist(),
        "shape":  list(frames.shape),
    }

KEYPOINTS_DIR   = Path("keypoints")
FEATURE_DIM     = 225      

_npy_raw_cache: dict[str, np.ndarray] = {}

_label_to_npy_path: dict[str, Path] = {}
for _p in sorted(KEYPOINTS_DIR.glob("*.npy")):
    _stem  = _p.stem
    _label = _stem.split("__", 1)[1] if "__" in _stem else _stem
    _label_to_npy_path.setdefault(_label, _p)


def _load_npy_for_word(word: str) -> np.ndarray | None:

    key = word.strip().lower()
    if key in _npy_raw_cache:
        return _npy_raw_cache[key]

    path = _label_to_npy_path.get(key)
    if path is None:
        log.debug("[avatar] no .npy found for word %r", word)
        return None

    try:
        arr = np.load(str(path)).astype(np.float32)
        if arr.ndim != 2 or arr.shape[1] != FEATURE_DIM:
            log.warning("[avatar] bad shape %s for %r — skip", arr.shape, word)
            return None
        _npy_raw_cache[key] = arr
        log.debug("[avatar] cached %r: %s from %s", word, arr.shape, path.name)
        return arr
    except Exception as e:
        log.warning("[avatar] could not load %s: %s", path, e)
        return None



WORD_MODEL_DIR       = Path("models")
WORD_MODEL_PATH      = WORD_MODEL_DIR / "model_weights.pth"
WORD_LABEL_MAP_PATH  = WORD_MODEL_DIR / "label_map.json"
WORD_IMG_SIZE        = 224
SIGN_HOLD_SECONDS       = 0.5
WORD_CONFIDENCE_MIN     = 0.80
PHRASE_SILENCE_SECONDS  = 2.0

_word_model   = None
_word_device  = "cpu"
_word_classes: list[str] = []


def _is_idle_label(label: str) -> bool:
    return label.strip().lower().startswith("idle")


try:
    with open(WORD_LABEL_MAP_PATH) as f:
        _label_map = json.load(f)  # {"0": "book", "1": "done", ...}
    _word_classes = [_label_map[str(i)] for i in range(len(_label_map))]

    _word_device = "cuda" if torch.cuda.is_available() else "cpu"

    state_dict = torch.load(str(WORD_MODEL_PATH), map_location=_word_device)

    _word_model = torchvision.models.resnet18(weights=None)
    _word_model.fc = nn.Linear(_word_model.fc.in_features, len(_word_classes))
    _word_model.load_state_dict(state_dict)
    _word_model.eval()
    _word_model.to(_word_device)

except Exception as e:
    _word_model = None
    log.error("[sign-word] could not load word model: %s", e)

_WORD_MEAN = np.array([0.485, 0.456, 0.406], dtype=np.float32)
_WORD_STD  = np.array([0.229, 0.224, 0.225], dtype=np.float32)


def _recognise_worker_word(jpeg_bytes: bytes) -> dict:
    if _word_model is None:
        return {"error": "word_model_not_loaded"}

    try:
        img = Image.open(io.BytesIO(jpeg_bytes)).convert("RGB")
        if img.size != (WORD_IMG_SIZE, WORD_IMG_SIZE):
            img = img.resize((WORD_IMG_SIZE, WORD_IMG_SIZE))
        arr = np.asarray(img, dtype=np.float32) / 255.0
        arr = (arr - _WORD_MEAN) / _WORD_STD
        x = torch.from_numpy(arr).permute(2, 0, 1).unsqueeze(0).float().to(_word_device)

        with torch.no_grad():
            logits = _word_model(x)
            probs  = torch.softmax(logits, dim=-1)[0]
            conf, idx = torch.max(probs, dim=-1)

        idx_val = int(idx.item())
        label = _word_classes[idx_val] if idx_val < len(_word_classes) else f"#{idx_val}"
        score = float(conf.item())
    except Exception as e:
        return {"error": f"word_inference_failed: {e}"}

    return {"label": label, "score": round(score, 4)}


# ── /ws/sign/{room_id} ────────────────────────────────────────────────────────

@app.websocket("/ws/sign/{room_id}")
async def sign_ws(websocket: WebSocket, room_id: str, client_id: str = None):
    room_id = room_id.upper()
    room    = rooms.get(room_id)
    if not room:
        await websocket.close(code=4004)
        return

    await websocket.accept()
    log.info("[sign_ws] client %r connected to room %r", client_id, room_id)
    loop = asyncio.get_running_loop()

    def get_signer_name():
        conn = room.connections.get(client_id)
        return conn["name"] if conn else "Unknown"

    state = {
        "candidate_label":    None,
        "candidate_start":    0.0,
        "candidate_confirmed": False,
        "phrase_words":       [],
        "finalize_task":      None,
    }

    async def _finalize_phrase_after_delay():
        try:
            await asyncio.sleep(PHRASE_SILENCE_SECONDS)
        except asyncio.CancelledError:
            return

        words = state["phrase_words"]
        if not words:
            return
        state["phrase_words"] = []

        phrase = " ".join(words)
        log.debug("[sign_ws] finalizing phrase: %r", phrase)

        await room.broadcast(
            {
                "type":         "sign_caption",
                "text":         phrase,
                "client_id":    client_id,
                "speaker_name": get_signer_name(),
                "confidence":   None,
            },
        )

        b64 = await _generate_tts(phrase)
        if b64:
            await _broadcast_tts(room, phrase, b64)

    def _schedule_finalize():
        if state["finalize_task"] and not state["finalize_task"].done():
            state["finalize_task"].cancel()
        state["finalize_task"] = asyncio.create_task(_finalize_phrase_after_delay())

    async def _handle_frame(payload: bytes):
        result = await loop.run_in_executor(_sign_executor, _recognise_worker_word, payload)

        now = loop.time()
        label = result.get("label")
        score = result.get("score", 0.0)

        debug_msg = {"type": "sign_debug", **result}

        if label is None or _is_idle_label(label) or score < WORD_CONFIDENCE_MIN:

            state["candidate_label"] = None
            state["candidate_confirmed"] = False
            debug_msg["rejected"] = True
            debug_msg["best_letter"] = label
            debug_msg["threshold"] = WORD_CONFIDENCE_MIN
            await websocket.send_text(json.dumps(debug_msg))
            return

        if label != state["candidate_label"]:
            state["candidate_label"] = label
            state["candidate_start"] = now
            state["candidate_confirmed"] = False

        held_for = now - state["candidate_start"]
        debug_msg["held_for"] = round(held_for, 2)
        await websocket.send_text(json.dumps(debug_msg))

        if state["candidate_confirmed"] or held_for < SIGN_HOLD_SECONDS:
            return  

        state["candidate_confirmed"] = True
        state["phrase_words"].append(label)
        _schedule_finalize()

        await room.broadcast(
            {
                "type":         "sign_word",
                "text":         label,
                "confidence":   score,
                "client_id":    client_id,
                "speaker_name": get_signer_name(),
                "method":       "word",
            },
        )

    try:
        while True:
            raw_bytes = await websocket.receive_bytes()

            asyncio.create_task(_handle_frame(raw_bytes))

    except WebSocketDisconnect:
        log.info("[sign_ws] client %r disconnected from room %r", client_id, room_id)
    except Exception as e:
        log.exception("[sign_ws] error for client %r: %s: %s", client_id, type(e).__name__, e)
    finally:
        if state["finalize_task"] and not state["finalize_task"].done():
            state["finalize_task"].cancel()