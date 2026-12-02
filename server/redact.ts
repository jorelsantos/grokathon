export function redactString(value: string, secrets: readonly string[]): string {
  let next = value;
  for (const secret of secrets) {
    if (secret.length < 8) continue;
    next = next.split(secret).join("[redacted]");
  }
  return next;
}
