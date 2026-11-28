import { useEffect, useRef, useState } from "react";

export interface StreamEventMessage {
  seq?: number;
  kind: string;
  payload: unknown;
}

export function useEventStream<T = unknown>(
  url: string | null,
  onMessage: (eventName: string, data: T) => void
): { connected: boolean; error: string | null } {
  const [connected, setConnected] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cbRef = useRef(onMessage);
  cbRef.current = onMessage;

  useEffect(() => {
    if (!url) {
      setConnected(false);
      return;
    }

    let closed = false;
    const es = new EventSource(url);

    es.onopen = () => {
      if (closed) return;
      setConnected(true);
      setError(null);
    };

    const handleNamed = (eventName: string) => (ev: MessageEvent) => {
      if (closed) return;
      try {
        const parsed = JSON.parse(ev.data) as T;
        cbRef.current(eventName, parsed);
      } catch {
        // ignore malformed frame
      }
    };

    const names = ["snapshot", "event", "room", "round", "vote", "slot", "auth_required", "status", "message"];
    const handlers = names.map((name) => {
      const h = handleNamed(name);
      es.addEventListener(name, h);
      return [name, h] as const;
    });

    es.onerror = () => {
      if (closed) return;
      setConnected(false);
      setError("Reconnecting live stream…");
    };

    return () => {
      closed = true;
      for (const [name, h] of handlers) {
        es.removeEventListener(name, h);
      }
      es.close();
    };
  }, [url]);

  return { connected, error };
}
