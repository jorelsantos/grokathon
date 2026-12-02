export const DEFAULT_WEBHOOK_TIMEOUT_MS = 8000;

export type WebhookResult =
  | { kind: "result"; status: number; json: unknown }
  | { kind: "accepted"; status: number }
  | { kind: "failed" };

export async function postJson(options: {
  url: string;
  body: unknown;
  timeoutMs: number;
  bearerToken?: string | null;
  fetchImpl: typeof fetch;
  logger: (message: string) => void;
}): Promise<WebhookResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs);
  const headers: Record<string, string> = {
    "content-type": "application/json",
    accept: "application/json",
  };
  if (options.bearerToken) headers.authorization = `Bearer ${options.bearerToken}`;
  try {
    const response = await options.fetchImpl(options.url, {
      method: "POST",
      headers,
      body: JSON.stringify(options.body),
      signal: controller.signal,
    });
    const text = await response.text();
    if (!response.ok) {
      options.logger(`Webhook answered ${response.status}.`);
      return { kind: "failed" };
    }
    if (response.status === 202 || text.trim() === "") return { kind: "accepted", status: response.status };
    try {
      const json = JSON.parse(text) as unknown;
      if (!json || typeof json !== "object" || Array.isArray(json)) return { kind: "accepted", status: response.status };
      return { kind: "result", status: response.status, json };
    } catch {
      options.logger("Webhook returned unreadable JSON.");
      return { kind: "accepted", status: response.status };
    }
  } catch {
    options.logger("Webhook did not answer in time.");
    return { kind: "failed" };
  } finally {
    clearTimeout(timer);
  }
}
