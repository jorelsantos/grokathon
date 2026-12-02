const KEY = "spiffy-ops-passcode";

function storage(): Storage | null {
  try {
    return globalThis.sessionStorage ?? null;
  } catch {
    return null;
  }
}

export function readOpsPasscode(): string {
  return storage()?.getItem(KEY) ?? "";
}

export function writeOpsPasscode(value: string): void {
  const code = value.trim();
  const box = storage();
  if (!box) return;
  if (!code) {
    box.removeItem(KEY);
    return;
  }
  box.setItem(KEY, code);
}

export function clearOpsPasscode(): void {
  storage()?.removeItem(KEY);
}

export function opsHeaders(json = false): Record<string, string> {
  const code = readOpsPasscode();
  return {
    accept: "application/json",
    ...(json ? { "content-type": "application/json" } : {}),
    ...(code ? { "X-Ops-Passcode": code } : {}),
  };
}
