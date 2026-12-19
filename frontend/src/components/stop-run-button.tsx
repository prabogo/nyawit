"use client";

import { useState } from "react";

import { Button } from "./ui";

const LABELS = {
  idle: "Stop",
  stopping: "Stopping…",
  stopped: "Stopping…",
} as const;

export function StopRunButton({
  endpoint,
  label = "Stop",
}: {
  endpoint: string;
  label?: string;
}) {
  const [state, setState] = useState<keyof typeof LABELS>("idle");
  const [failed, setFailed] = useState(false);

  async function stop() {
    setFailed(false);
    setState("stopping");

    try {
      const response = await fetch(endpoint, {
        method: "POST",
        cache: "no-store",
      });
      if (response.redirected || response.status === 401) {
        window.location.replace("/logout?reason=session_expired");
        return;
      }
      if (!response.ok) {
        throw new Error("stop failed");
      }
      setState("stopped");
    } catch {
      setState("idle");
      setFailed(true);
    }
  }

  return (
    <div className="flex items-center gap-2">
      <Button
        type="button"
        variant="danger"
        size="sm"
        disabled={state !== "idle"}
        loading={state === "stopping"}
        onClick={() => void stop()}
      >
        {state === "idle" ? label : LABELS[state]}
      </Button>
      {failed ? (
        <span className="text-xs text-warning-700 dark:text-warning-300">
          Could not stop the run. Try again.
        </span>
      ) : null}
    </div>
  );
}
