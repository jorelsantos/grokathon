import { useEffect, useState } from "react";
import { getJob } from "./api.ts";
import type { CustomerJob } from "./model.ts";

const LIVE_MS = 2000;

export function useCustomerJob(
  id: string,
  live = false,
): {
  job: CustomerJob | null;
  missing: boolean;
  error: string;
  reload: () => void;
} {
  const [attempt, setAttempt] = useState(0);
  const [job, setJob] = useState<CustomerJob | null>(null);
  const [missing, setMissing] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    let ignore = false;
    setJob(null);
    setMissing(false);
    setError("");
    void getJob(id, controller.signal).then((result) => {
      if (ignore || (!result.ok && result.aborted)) return;
      if (!result.ok) {
        if (result.missing) setMissing(true);
        else setError(result.error);
        return;
      }
      setJob(result.job);
    });
    return () => {
      ignore = true;
      controller.abort();
    };
  }, [id, attempt]);

  useEffect(() => {
    if (!live) return;
    let ignore = false;
    const pull = () => {
      if (document.visibilityState === "hidden") return;
      void getJob(id).then((result) => {
        if (ignore || !result.ok) return;
        setJob(result.job);
      });
    };
    const timer = window.setInterval(pull, LIVE_MS);
    window.addEventListener("focus", pull);
    document.addEventListener("visibilitychange", pull);
    return () => {
      ignore = true;
      window.clearInterval(timer);
      window.removeEventListener("focus", pull);
      document.removeEventListener("visibilitychange", pull);
    };
  }, [id, live]);

  return { job, missing, error, reload: () => setAttempt((value) => value + 1) };
}
