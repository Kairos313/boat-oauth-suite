import { useEffect, useReducer } from "react";
import { useEventStream } from "@suite/ui";
import type { RunView, StreamMessage } from "../shared/types.ts";
import { api } from "./api.ts";
import { EMPTY_RUN_STATE, reduceStream, type RunStreamState } from "./runState.ts";

type Action =
  | { kind: "reset" }
  | { kind: "message"; msg: StreamMessage; receivedAt: number }
  | { kind: "run"; run: RunView; receivedAt: number };

function reducer(state: RunStreamState, action: Action): RunStreamState {
  switch (action.kind) {
    case "reset":
      return EMPTY_RUN_STATE;
    case "message":
      return reduceStream(state, action.msg, action.receivedAt);
    case "run":
      return reduceStream(
        state,
        { type: "run_updated", runId: action.run.id, run: action.run },
        action.receivedAt
      );
  }
}

/**
 * Live state for one run: the run itself plus each slot's event feed, kept
 * current by the multiplexed server-sent event stream.
 */
export function useRunStream(runId: string | null): RunStreamState & {
  connected: boolean;
  streamError: string | null;
  /** Folds in a run returned by an action (crown, reap, interrupt) without waiting for the stream. */
  applyRun: (run: RunView) => void;
} {
  const [state, dispatch] = useReducer(reducer, EMPTY_RUN_STATE);

  useEffect(() => {
    dispatch({ kind: "reset" });
  }, [runId]);

  const { connected, error } = useEventStream<StreamMessage>(
    runId ? api.streamUrl(runId) : null,
    (_eventName, msg) => {
      if (!msg || typeof msg !== "object" || !("type" in msg)) return;
      if ("runId" in msg && msg.runId !== runId) return;
      dispatch({ kind: "message", msg, receivedAt: Date.now() });
    }
  );

  return {
    ...state,
    connected,
    streamError: error,
    applyRun: (run) => {
      if (run.id === runId) dispatch({ kind: "run", run, receivedAt: Date.now() });
    },
  };
}
