import { useEffect, useState } from "react";
import { getJob } from "./api.ts";
import type { CustomerJob } from "./model.ts";

export function useCustomerJob(id: string): {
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
    setJob(null);
    setMissing(false);
    setError("");
    void getJob(id, controller.signal).then((result) => {
      if (!result.ok && result.aborted) return;
      if (!result.ok) {
        if (result.missing) setMissing(true);
        else setError(result.error);
        return;
      }
      setJob(result.job);
    });
    return () => controller.abort();
  }, [id, attempt]);

  return { job, missing, error, reload: () => setAttempt((value) => value + 1) };
}
