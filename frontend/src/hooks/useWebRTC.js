import { useEffect, useRef, useCallback, useState } from "react";

const ICE_SERVERS = {
  iceServers: [
    { urls: "stun:stun.l.google.com:19302" },
    { urls: "stun:stun1.l.google.com:19302" },
    { urls: "stun:stun2.l.google.com:19302" },
    { urls: "stun:stun3.l.google.com:19302" },
  ],
};

export function useWebRTC(localStream, wsRef, users, user) {
  const pcsRef = useRef({});
  const makingOfferRef = useRef({});
  const [remoteStreams, setRemoteStreams] = useState({});
  const localStreamRef = useRef(localStream);

  useEffect(() => {
    localStreamRef.current = localStream;
  }, [localStream]);

  // ---------- helpers ----------

  const sendWS = useCallback((msg) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify(msg));
    }
  }, [wsRef]);

  const addLocalTracks = useCallback((pc) => {
    const stream = localStreamRef.current;
    if (!stream) return;
    const senders = pc.getSenders();
    stream.getTracks().forEach((track) => {
      if (!senders.find((s) => s.track?.id === track.id)) {
        pc.addTrack(track, stream);
      }
    });
  }, []);

  const createPc = useCallback((peerId) => {
    if (pcsRef.current[peerId]) return pcsRef.current[peerId];

    const pc = new RTCPeerConnection(ICE_SERVERS);
    pcsRef.current[peerId] = pc;
    makingOfferRef.current[peerId] = false;

    pc.onicecandidate = (e) => {
      if (e.candidate) {
        sendWS({ type: "webrtc_ice", target: peerId, candidate: e.candidate });
      }
    };

    pc.ontrack = (e) => {
      const remoteStream = e.streams[0];
      if (remoteStream) {
        setRemoteStreams((prev) => ({ ...prev, [peerId]: remoteStream }));
      }
    };

    pc.onconnectionstatechange = () => {
      if (["disconnected", "failed", "closed"].includes(pc.connectionState)) {
        setRemoteStreams((prev) => {
          const next = { ...prev };
          delete next[peerId];
          return next;
        });
        delete pcsRef.current[peerId];
        delete makingOfferRef.current[peerId];
      }
    };

    pc.onnegotiationneeded = async () => {
      if (user.clientId > peerId) return; // polite peer — wait for offer from other side
      try {
        makingOfferRef.current[peerId] = true;
        const offer = await pc.createOffer();
        if (pc.signalingState !== "stable") return;
        await pc.setLocalDescription(offer);
        sendWS({ type: "webrtc_offer", target: peerId, offer: pc.localDescription });
      } catch (e) {
        console.warn("onnegotiationneeded offer error", e);
      } finally {
        makingOfferRef.current[peerId] = false;
      }
    };

    return pc;
  }, [sendWS, user.clientId]);

  // ---------- signal handler ----------

  const handleSignal = useCallback(async (msg) => {
    const peerId = msg.from;

    if (msg.type === "webrtc_offer") {
      let pc = pcsRef.current[peerId];
      if (!pc) {
        pc = createPc(peerId);
        addLocalTracks(pc); // crucial: add tracks BEFORE setting remote desc
      }

      const offerCollision =
        makingOfferRef.current[peerId] ||
        pc.signalingState !== "stable";

      // Impolite peer (lower id) ignores collisions; polite peer rolls back
      const isPolite = user.clientId > peerId;
      if (offerCollision && !isPolite) return;

      try {
        if (offerCollision) {
          await Promise.all([
            pc.setLocalDescription({ type: "rollback" }),
            pc.setRemoteDescription(new RTCSessionDescription(msg.offer)),
          ]);
        } else {
          await pc.setRemoteDescription(new RTCSessionDescription(msg.offer));
        }
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        sendWS({ type: "webrtc_answer", target: peerId, answer: pc.localDescription });
      } catch (e) {
        console.warn("answer error", e);
      }
    }

    if (msg.type === "webrtc_answer") {
      const pc = pcsRef.current[peerId];
      if (!pc) return;
      if (pc.signalingState === "stable") return; // already handled
      try {
        await pc.setRemoteDescription(new RTCSessionDescription(msg.answer));
      } catch (e) {
        console.warn("set answer error", e);
      }
    }

    if (msg.type === "webrtc_ice") {
      const pc = pcsRef.current[peerId];
      if (!pc) return;
      try {
        await pc.addIceCandidate(new RTCIceCandidate(msg.candidate));
      } catch (e) {
        if (e.name !== "InvalidStateError") console.warn("ice error", e);
      }
    }
  }, [createPc, addLocalTracks, sendWS, user.clientId]);

  // ---------- connect to each new peer ----------

  useEffect(() => {
    if (!localStream) return;

    users.forEach((u) => {
      if (u.client_id === user.clientId) return;
      if (pcsRef.current[u.client_id]) return; // already connected

      const pc = createPc(u.client_id);
      addLocalTracks(pc);

    });
  }, [users, user.clientId, localStream, createPc, addLocalTracks]);

  // ---------- replace video track on camera switch ----------

  useEffect(() => {
    if (!localStream) return;
    localStream.getVideoTracks().forEach((newTrack) => {
      Object.values(pcsRef.current).forEach((pc) => {
        const sender = pc.getSenders().find((s) => s.track?.kind === "video");
        if (sender) sender.replaceTrack(newTrack);
      });
    });
  }, [localStream]);

  useEffect(() => {
    return () => {
      Object.values(pcsRef.current).forEach((pc) => pc.close());
      pcsRef.current = {};
    };
  }, []);

  return { remoteStreams, handleSignal };
}