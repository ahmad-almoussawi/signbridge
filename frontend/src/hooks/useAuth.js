// src/hooks/useAuth.js
import { useState, useEffect, useCallback, useRef } from "react";
import { onAuthChange, getUserProfile } from "../firebase";

const RETRY_ATTEMPTS = 8;
const RETRY_BASE_MS  = 200;

export function useAuth() {
  const [authUser, setAuthUser] = useState(undefined); // undefined = still loading
  const [profile,  setProfile]  = useState(null);
  const [profileLoading, setProfileLoading] = useState(false);


  const runIdRef = useRef(0);

  const loadProfile = useCallback(async (firebaseUser) => {
    const runId = ++runIdRef.current;
    setProfileLoading(true);

    for (let i = 0; i < RETRY_ATTEMPTS; i++) {
      if (runId !== runIdRef.current) return null; // superseded

      try {
        const prof = await getUserProfile(firebaseUser.uid);
        if (prof?.name) {
          if (runId !== runIdRef.current) return null;
          setProfile(prof);
          setProfileLoading(false);
          return prof;
        }
      } catch {
        // Offline or rules hiccup — fall through and retry.
      }


      try {
        await firebaseUser.reload();
      } catch {
        // Reload failed (offline) — continue with the cached user.
      }

      if (runId !== runIdRef.current) return null;

      if (firebaseUser.displayName) {

        setProfile((p) =>
          p?.name ? p : { name: firebaseUser.displayName, email: firebaseUser.email }
        );
      }

      await new Promise((r) => setTimeout(r, RETRY_BASE_MS * (i + 1)));
    }

    if (runId === runIdRef.current) setProfileLoading(false);
    return null;
  }, []);

  useEffect(() => {
    const unsub = onAuthChange(async (firebaseUser) => {
      if (firebaseUser) {
        setAuthUser(firebaseUser);
        await loadProfile(firebaseUser);
      } else {
        runIdRef.current++; 
        setAuthUser(null);
        setProfile(null);
        setProfileLoading(false);
      }
    });
    return unsub;
  }, [loadProfile]);

  const nameReady = !!(profile?.name || authUser?.displayName);

  return {
    authUser,
    profile,
    nameReady,
    profileLoading,
    loading: authUser === undefined,
    refreshProfile: () => (authUser ? loadProfile(authUser) : Promise.resolve(null)),
  };
}