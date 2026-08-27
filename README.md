# SignBridge 

**Real-time, bidirectional sign language translation platform** — bridging the communication gap between deaf and hearing people in both directions.

SignBridge translates **sign → speech** (webcam sign recognition spoken aloud) and **speech/text → sign** (a 3D avatar performs the signs), in real time, in the browser and as a native Android app.

> Graduation project — B.Sc. Computer Science, Islamic University of Lebanon (2026). Grade: **87/100**.

---

## Demo

### Sign recognition — live landmark tracking

MediaPipe Holistic extracts pose and hand landmarks from the webcam feed in real
time; the recognized word appears with a confidence meter as the sign is held.

![Live hand and pose landmark tracking recognizing the sign for "Please"](docs/screenshots/sign-detection.jpg)

### Sign → text

A deaf participant signs; the recognized words are sent to the room and shown as
live captions to hearing participants. Left: the signer's view in deaf mode.
Right: what the hearing participant receives.

![Deaf and hearing views side by side, a signed "hello" arriving as a caption](docs/screenshots/sign-to-text.jpg)

### Speech → sign

Speech from hearing participants is transcribed with faster-whisper, and the 3D
avatar performs the corresponding signs from the keypoint database.

![The 3D avatar signing "hello" in response to a spoken message](docs/screenshots/speech-to-sign.jpg)

---

## Features

- **Sign → Text/Speech:** live webcam feed → MediaPipe Holistic landmark extraction → PyTorch (ResNet-18) classification → recognized words spoken aloud via text-to-speech
- **Speech → Sign:** microphone audio → faster-whisper (distil-large-v3) transcription → 3D avatar (Three.js) performs the corresponding signs from recorded keypoint sequences
- **Text → Sign:** typed input rendered by the same 3D signing avatar
- **Real-time streaming** over WebSocket / WebRTC between browser and backend
- **User accounts** with Firebase Authentication and Firestore
- **Android app** — the same React codebase packaged as a native APK with Capacitor (identical UI and logic, no rewrite)

## Architecture

```
┌─────────────────────┐        WebSocket / WebRTC        ┌──────────────────────────┐
│  Frontend (React)    │ ◄──────────────────────────────► │  Backend (FastAPI)        │
│  • Vite              │                                   │  • MediaPipe Holistic     │
│  • Three.js avatar   │        REST (auth, config)        │  • PyTorch ResNet-18      │
│  • Capacitor→Android │ ◄──────────────────────────────► │  • faster-whisper STT     │
└─────────┬───────────┘                                   │  • edge-tts TTS           │
          │                                               └──────────┬───────────────┘
          ▼                                                          ▼
   Firebase Auth / Firestore                              keypoints/ (sign database)
```

- **`frontend/`** — React + Vite SPA; Three.js signing avatar; Capacitor Android project
- **`backend/`** — FastAPI server: landmark extraction, sign classification, speech-to-text, text-to-speech, WebSocket streaming; `keypoints/` holds the word→sign keypoint database used to animate the avatar
- **`training/`** — data collection and model training scripts (PyTorch)

## Tech Stack

| Layer | Technology |
|---|---|
| Computer vision | MediaPipe Holistic |
| Sign classification | PyTorch (ResNet-18) |
| Speech-to-text | faster-whisper (distil-large-v3) |
| Text-to-speech | edge-tts |
| Avatar rendering | Three.js |
| Backend | FastAPI, WebSocket, WebRTC |
| Frontend | React, Vite |
| Mobile | Capacitor (native Android APK) |
| Auth & data | Firebase Authentication, Firestore |

## Getting Started

### Prerequisites

- Node.js 18+, Python 3.10+
- A Firebase project (Authentication + Firestore enabled)
- **GPU (optional but recommended):** the speech-to-text and sign-recognition models run on an NVIDIA GPU when CUDA is available, and fall back to CPU automatically otherwise. CPU works, but transcription and recognition will be noticeably slower.

### Backend

```bash
cd backend
python -m venv venv
venv\Scripts\activate        # Windows  (source venv/bin/activate on Linux/macOS)
pip install -r requirements.txt
uvicorn main:app --host 0.0.0.0 --port 8000
```

> **Note:** the trained sign-recognition model weights are not included in this repo. The speech→sign and text→sign avatar pathways work out of the box (the keypoint database is included); sign→text recognition requires training a model with the scripts in `training/`.

### Frontend

```bash
cd frontend
npm install
cp .env.example .env.local   # then fill in your Firebase config and API host
npm run dev
```

### Android

```bash
cd frontend
npm run build
npx cap sync android
npx cap open android         # build/run from Android Studio
```

## Configuration

All secrets and environment-specific values are provided via environment variables. No credentials are stored in this repository.

- **Frontend** — see [`frontend/.env.example`](frontend/.env.example): your Firebase config and `VITE_API_HOST` (the backend host). Copy it to `frontend/.env.local`.
- **Backend** — see [`backend/.env.example`](backend/.env.example): `ALLOWED_ORIGINS`, a comma-separated list of origins permitted to call the API (CORS). Defaults to `http://localhost:5173` (the Vite dev server) if unset. Set it to your deployed frontend origin in production.

## License

MIT — see [LICENSE](LICENSE).

## Contact

[![GitHub](https://img.shields.io/badge/GitHub-ahmad--almoussawi-181717?style=flat&logo=github)](https://github.com/ahmad-almoussawi)
[![LinkedIn](https://img.shields.io/badge/LinkedIn-ahmad--almoussawi-0A66C2?style=flat&logo=linkedin)](https://www.linkedin.com/in/ahmad-almoussawi)
[![Email](https://img.shields.io/badge/Email-ahmadalmoussawilb%40gmail.com-D14836?style=flat&logo=gmail)](mailto:ahmadalmoussawilb@gmail.com)
