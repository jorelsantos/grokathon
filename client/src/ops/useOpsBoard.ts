import { useEffect, useRef, useState } from "react";
import { clearOpsPasscode, opsHeaders, readOpsPasscode, writeOpsPasscode } from "./passcode.ts";
import { parseOpsState, type OpsBoardView } from "./model.ts";

const OPS_POLL_MS = 3000;

export function useOpsBoard() {
  const [board, setBoard] = useState<OpsBoardView | null>(null);
  const [date, setDate] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [needsPasscode, setNeedsPasscode] = useState(false);
  const [passcodeError, setPasscodeError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const ticket = useRef(0);
  const loaded = useRef(false);
  const blocked = useRef(false);
  const dateRef = useRef<string | null>(null);
  dateRef.current = date;

  useEffect(() => {
    let ignore = false;
    const pull = (background: boolean) => {
      if (blocked.current) return;
      if (background && document.visibilityState === "hidden") return;
      const generation = ticket.current;
      const selected = dateRef.current;
      const path = selected ? `/api/state?date=${encodeURIComponent(selected)}` : "/api/state";
      void (async () => {
        try {
          const response = await fetch(path, { headers: opsHeaders() });
          const payload = await readJson(response);
          if (ignore || generation !== ticket.current) return;
          if (response.status === 401) {
            const sent = Boolean(readOpsPasscode());
            clearOpsPasscode();
            blocked.current = true;
            setNeedsPasscode(true);
            setPasscodeError(sent ? "That passcode did not match." : "");
            return;
          }
          const parsed = response.ok ? parseOpsState(payload) : null;
          if (!parsed) {
            if (!loaded.current) setError(response.ok ? "We couldn't read that day." : errorText(payload, "The API did not answer."));
            return;
          }
          loaded.current = true;
          blocked.current = false;
          setNeedsPasscode(false);
          setPasscodeError("");
          setError("");
          setBoard(parsed);
          setDate((current) => current ?? parsed.serviceDate);
        } catch {
          if (!ignore && generation === ticket.current && !loaded.current) setError("The API did not answer.");
        }
      })();
    };
    pull(false);
    const timer = window.setInterval(() => pull(true), OPS_POLL_MS);
    const wake = () => pull(true);
    window.addEventListener("focus", wake);
    document.addEventListener("visibilitychange", wake);
    return () => {
      ignore = true;
      ticket.current += 1;
      window.clearInterval(timer);
      window.removeEventListener("focus", wake);
      document.removeEventListener("visibilitychange", wake);
    };
  }, [date, attempt]);

  async function apply(path: string, body: unknown) {
    if (busy || blocked.current) return;
    const current = ++ticket.current;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(path, {
        method: "POST",
        headers: opsHeaders(true),
        body: JSON.stringify(body),
      });
      const payload = await readJson(response);
      if (current !== ticket.current) return;
      if (response.status === 401) {
        const sent = Boolean(readOpsPasscode());
        clearOpsPasscode();
        blocked.current = true;
        setNeedsPasscode(true);
        setPasscodeError(sent ? "That passcode did not match." : "");
        return;
      }
      if (!response.ok) {
        setError(errorText(payload, "That did not go through."));
        return;
      }
      const parsed = parseOpsState(payload);
      if (!parsed) {
        setError("We couldn't read that day.");
        return;
      }
      setBoard(parsed);
      setDate(parsed.serviceDate);
    } catch {
      if (current === ticket.current) setError("The API did not answer.");
    } finally {
      if (current === ticket.current) setBusy(false);
    }
  }

  function chooseDate(next: string) {
    if (next === date) return;
    loaded.current = false;
    setDate(next);
  }

  function submitPasscode(value: string) {
    const code = value.trim();
    if (!code) {
      setPasscodeError("Enter the ops passcode.");
      return;
    }
    writeOpsPasscode(code);
    blocked.current = false;
    setNeedsPasscode(false);
    setPasscodeError("");
    loaded.current = false;
    setAttempt((value) => value + 1);
  }

  return {
    board,
    error,
    busy,
    needsPasscode,
    passcodeError,
    apply,
    chooseDate,
    submitPasscode,
  };
}

async function readJson(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

function errorText(payload: unknown, fallback: string): string {
  if (!payload || typeof payload !== "object" || Array.isArray(payload) || !("error" in payload)) return fallback;
  const error = payload.error;
  if (typeof error !== "string" || !error.includes(" ")) return fallback;
  return error.trim();
}
