export const DEFAULT_WEBHOOK_TIMEOUT_MS = 8000;

export type WebhookResult =
  | { ok: true; status: number; json: unknown | null }
  | { ok: false };

export async function postJson(options: {
  url: string;
  body: unknown;
  timeoutMs: number;
  fetchImpl: typeof fetch;
  logger: (message: string) => void;
}): Promise<WebhookResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs);
  try {
    const response = await options.fetchImpl(options.url, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify(options.body),
      signal: controller.signal,
    });
    const text = await response.text();
    if (!response.ok && response.status !== 202) {
      options.logger(`Webhook answered ${response.status}.`);
      return { ok: false };
    }
    if (response.status === 202) return { ok: true, status: 202, json: null };
    if (text.trim() === "") return { ok: true, status: response.status, json: null };
    try {
      return { ok: true, status: response.status, json: JSON.parse(text) as unknown };
    } catch {
      options.logger("Webhook returned unreadable JSON.");
      return { ok: false };
    }
  } catch {
    options.logger("Webhook did not answer in time.");
    return { ok: false };
  } finally {
    clearTimeout(timer);
  }
}
