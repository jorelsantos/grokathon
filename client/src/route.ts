export type Screen =
  | { name: "inquiry" }
  | { name: "ops" }
  | { name: "crew" }
  | { name: "quote"; jobId: string }
  | { name: "track"; jobId: string };

export function routeFromPath(input: string): Screen {
  const withoutHash = input.split("#")[0] ?? "/";
  const pathOnly = withoutHash.split("?")[0] ?? "/";
  const path = pathOnly.length > 1 && pathOnly.endsWith("/") ? pathOnly.slice(0, -1) : pathOnly;
  if (path === "/ops") return { name: "ops" };
  if (path === "/crew") return { name: "crew" };
  const quote = /^\/quote\/([^/]+)$/.exec(path);
  const quoteId = quote?.[1];
  if (quoteId) return { name: "quote", jobId: decodeURIComponent(quoteId) };
  const track = /^\/track\/([^/]+)$/.exec(path);
  const trackId = track?.[1];
  if (trackId) return { name: "track", jobId: decodeURIComponent(trackId) };
  return { name: "inquiry" };
}
