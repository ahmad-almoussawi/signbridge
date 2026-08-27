// src/components/SignFeedback.jsx

import "./SignFeedback.css";

export function SignFeedback({ status }) {
  if (!status) return null;
  const { phase, label, progress, words, silence } = status;

  if (phase === "idle") {
    return (
      <div className="sf-badge sf-idle" title="No sign currently detected">
        <span className="sf-dot" />
        <span>Watching</span>
      </div>
    );
  }

  if (phase === "holding") {
    return (
      <div className="sf-badge sf-holding" title="Hold the sign steady to send it">
        <span className="sf-dot sf-dot-active" />
        <span className="sf-word">{label}</span>
        <div className="sf-bar">
          <div className="sf-bar-fill" style={{ width: `${Math.min(100, progress * 100)}%` }} />
        </div>
      </div>
    );
  }

  if (phase === "confirmed") {
    return (
      <div className="sf-badge sf-confirmed" title="Sign recognised and sent">
        <IconCheck />
        <span className="sf-word">{label}</span>
        <span className="sf-sent">sent</span>
      </div>
    );
  }

  // phase === "queued": one or more words confirmed, counting down to send
  return (
    <div className="sf-badge sf-queued" title="Sending this phrase shortly">
      <span className="sf-queue-words">{words.join(" ")}</span>
      <div className="sf-bar sf-bar-drain">
        <div className="sf-bar-fill" style={{ width: `${Math.max(0, 100 - silence * 100)}%` }} />
      </div>
    </div>
  );
}

function IconCheck() {
  return (
    <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3"
      strokeLinecap="round" strokeLinejoin="round">
      <polyline points="20 6 9 17 4 12" />
    </svg>
  );
}
