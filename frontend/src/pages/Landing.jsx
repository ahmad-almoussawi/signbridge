// src/pages/Landing.jsx
import { useEffect, useRef, useState } from "react";
import Logo from "../components/Logo";
import "./Landing.css";

export default function Landing({ onEnter }) {
  const [scrolled, setScrolled] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    window.addEventListener("scroll", onScroll);
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  return (
    <div className="landing">
      <nav className={`l-nav ${scrolled ? "l-nav-scrolled" : ""}`}>
        <div className="l-nav-brand">
          <Logo size={22} />
          <span>SignBridge</span>
        </div>



        <div className={`l-nav-links ${menuOpen ? "l-nav-links-open" : ""}`}>
          <a href="#how" onClick={() => setMenuOpen(false)}>How it works</a>
          <a href="#capabilities" onClick={() => setMenuOpen(false)}>Capabilities</a>
          <button className="l-nav-cta" onClick={onEnter}>Sign in</button>
        </div>
      </nav>

      <section className="l-hero">
        <div className="node-field" />
        <div className="l-hero-copy">
          <p className="l-eyebrow">Real-time interpretation, built in</p>
          <h1 className="l-hero-title">
            Meetings that translate<br />
            <em>both directions</em>, in real time
          </h1>
          <p className="l-hero-sub">
            SignBridge listens to speech and renders it as sign, and watches
            sign and renders it as speech — so a deaf participant and a
            hearing one can simply have a conversation, without anyone
            standing between them.
          </p>
          <div className="l-hero-actions">
            <button className="l-btn-primary" onClick={onEnter}>Start a meeting</button>
            <a className="l-btn-ghost" href="#how">See how it works</a>
          </div>
          <div className="l-hero-meta">
            <span><strong>1.4s</strong> average round trip</span>
            <span className="l-meta-div" />
            <span><strong>Two</strong> directions, one session</span>
            <span className="l-meta-div" />
            <span><strong>Browser</strong> only, nothing to install</span>
          </div>
        </div>

        <WaveformPanel />
      </section>

      <section className="l-how" id="how">
        <div className="l-section-head">
          <p className="l-eyebrow">How a session works</p>
          <h2 className="l-section-title">One conversation, translated on both sides</h2>
        </div>

        <div className="l-flow">
          <FlowColumn
            tone="signal"
            direction="Hearing to deaf"
            steps={[
              ["Speech is captured", "Microphone audio is transcribed as the teacher speaks."],
              ["Language is parsed", "The transcript is cleaned and reduced to its signing units."],
              ["Avatar signs it back", "A 3D avatar renders the message in sign, word by word."],
            ]}
          />
          <div className="l-flow-divider">
            <span className="l-flow-seam" />
          </div>
          <FlowColumn
            tone="sign"
            direction="Deaf to hearing"
            steps={[
              ["Sign is captured", "A webcam tracks hand, face, and body landmarks at 30fps."],
              ["Gestures are recognized", "A sequence model maps the motion to language."],
              ["Speech plays for the room", "The result is synthesized and spoken aloud for everyone."],
            ]}
          />
        </div>
      </section>

      <section className="l-capabilities" id="capabilities">
        <div className="l-section-head">
          <p className="l-eyebrow">Built for the classroom</p>
          <h2 className="l-section-title">What's actually running under the hood</h2>
        </div>

        <div className="l-cap-grid">
          <CapCard
            title="Sign recognition"
            desc="Hand, face, and body landmarks tracked at 30fps and resolved by a sequence model trained on continuous signing, not isolated gestures."
          />
          <CapCard
            title="Speech to sign"
            desc="Live transcription is parsed into signing order and handed to a rendering engine that animates the result without a visible delay between speaker and signer."
          />
          <CapCard
            title="Two-way by default"
            desc="Most captioning tools only go one direction. Here, a deaf participant can respond in sign and be heard by everyone else in the room, immediately."
          />
          <CapCard
            title="Low end-to-end latency"
            desc="Audio, video, and translation run over a single real-time connection, tuned to keep pace with natural conversational turn-taking."
          />
          <CapCard
            title="Nothing to install"
            desc="Runs in a standard browser with a webcam and a microphone. No plugin, no dedicated capture device, no separate app for participants to download."
          />
          <CapCard
            title="Designed for classrooms"
            desc="Room codes, host controls, and a layout built around one teacher and many students — not a generic meeting room repurposed for this."
          />
        </div>
      </section>

      <section className="l-cta">
        <div className="l-cta-box">
          <div className="node-field" />
          <h2>Start your first session</h2>
          <p>Create a room, share the code, and begin. No account required to join.</p>
          <button className="l-btn-primary large" onClick={onEnter}>Open SignBridge</button>
        </div>
      </section>

      <footer className="l-footer">
        <div className="l-footer-brand">
          <Logo size={18} />
          <span>SignBridge</span>
        </div>
      </footer>
    </div>
  );
}

function FlowColumn({ direction, steps, tone }) {
  return (
    <div className="l-flow-col">
      <p className={`l-flow-direction l-flow-direction-${tone}`}>{direction}</p>
      <ol className="l-flow-steps">
        {steps.map(([title, desc], i) => (
          <li key={title} className="l-flow-step">
            <span className={`l-flow-index l-flow-index-${tone}`}>{String(i + 1).padStart(2, "0")}</span>
            <div>
              <p className="l-flow-step-title">{title}</p>
              <p className="l-flow-step-desc">{desc}</p>
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}

function CapCard({ title, desc }) {
  return (
    <div className="l-cap-card tilt-card">
      <h3>{title}</h3>
      <p>{desc}</p>
    </div>
  );
}

// ── Signature element ──────────────────────────────────────────────────
// A speech waveform that settles into a fixed signed shape on a loop —
// the visual thesis of the product, rendered live rather than as a photo.
// Bars shift from amber (speech) to teal (sign) as they settle, making
// the dual-accent system literal rather than decorative.
function WaveformPanel() {
  const canvasRef = useRef(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas.getContext("2d");
    let frame;
    let t = 0;

    const resize = () => {
      const rect = canvas.parentElement.getBoundingClientRect();
      canvas.width = rect.width * window.devicePixelRatio;
      canvas.height = rect.height * window.devicePixelRatio;
      canvas.style.width = rect.width + "px";
      canvas.style.height = rect.height + "px";
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.scale(window.devicePixelRatio, window.devicePixelRatio);
    };
    resize();
    window.addEventListener("resize", resize);

    const barCount = 42;
    const cycle = 5200; // ms for one full speech -> settle -> reset loop

    const draw = () => {
      t += 16;
      const phase = t % cycle;
      const w = canvas.width / window.devicePixelRatio;
      const h = canvas.height / window.devicePixelRatio;
      ctx.clearRect(0, 0, w, h);

      const speakingWindow = cycle * 0.62;
      const settleProgress = Math.min(1, Math.max(0, (phase - speakingWindow) / (cycle * 0.18)));
      const isSettled = phase > speakingWindow;

      const gap = w / barCount;
      for (let i = 0; i < barCount; i++) {
        const x = i * gap + gap / 2;
        const seed = Math.sin(i * 12.9898) * 43758.5453;
        const noise = (seed - Math.floor(seed));
        const speechHeight = (Math.sin(phase * 0.012 + i * 0.5) * 0.35 + noise * 0.5 + 0.4) * h * 0.62;

        // target "signed" shape: a calm ascending-then-descending arc
        const norm = i / barCount;
        const targetHeight = (Math.sin(norm * Math.PI) * 0.55 + 0.18) * h * 0.62;

        const height = isSettled
          ? speechHeight + (targetHeight - speechHeight) * easeOutCubic(settleProgress)
          : speechHeight;

        const barColor = isSettled
          ? mixColor("#92969f", "#33c2b3", easeOutCubic(settleProgress))
          : mixColor("#92969f", "#d97a3f", 0.35);

        ctx.fillStyle = barColor;
        const barW = Math.max(2, gap * 0.42);
        const y = (h - height) / 2;
        roundRect(ctx, x - barW / 2, y, barW, height, barW / 2);
        ctx.fill();
      }

      frame = requestAnimationFrame(draw);
    };
    draw();

    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", resize);
    };
  }, []);

  return (
    <div className="l-waveform-panel">
      <div className="l-waveform-glow" />
      <canvas ref={canvasRef} />
      <div className="l-waveform-caption">
        <span className="l-waveform-dot" />
        speech, resolving into sign
      </div>
    </div>
  );
}

function easeOutCubic(x) { return 1 - Math.pow(1 - x, 3); }

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function mixColor(c1, c2, t) {
  const a = hexToRgb(c1), b = hexToRgb(c2);
  const r = Math.round(a.r + (b.r - a.r) * t);
  const g = Math.round(a.g + (b.g - a.g) * t);
  const bl = Math.round(a.b + (b.b - a.b) * t);
  return `rgb(${r},${g},${bl})`;
}

function hexToRgb(hex) {
  const v = parseInt(hex.slice(1), 16);
  return { r: (v >> 16) & 255, g: (v >> 8) & 255, b: v & 255 };
}