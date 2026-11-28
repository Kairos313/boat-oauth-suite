export const CANARY_DESKTOP_TOKEN = "CANARY_DESKTOP_SECRET_9918273645";
export const CANARY_HOST_TOKEN = "CANARY_HOST_SECRET_4455667788";
export const CANARY_API_TOKEN = "boat_CANARY_API_KEY_1122334455";
export const CANARY_REFRESH_TOKEN = "boatrt_CANARY_REFRESH_6677889900";

export const ALL_CANARIES = [
  CANARY_DESKTOP_TOKEN,
  CANARY_HOST_TOKEN,
  CANARY_API_TOKEN,
  CANARY_REFRESH_TOKEN,
] as const;

export function findCanaryLeaks(payload: unknown): string[] {
  const serialized = typeof payload === "string" ? payload : JSON.stringify(payload ?? "");
  return ALL_CANARIES.filter((c) => serialized.includes(c));
}

export function assertNoCanaryLeak(payload: unknown, context = "response"): void {
  const leaks = findCanaryLeaks(payload);
  if (leaks.length > 0) {
    throw new Error(`Security leak detected in ${context}: found canary(ies) ${leaks.join(", ")}`);
  }
}
