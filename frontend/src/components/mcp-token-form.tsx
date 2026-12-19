"use client";

import { useActionState, useState } from "react";

import type { CreateApiTokenState } from "@/app/dashboard/mcp/actions";
import { Button, Input } from "./ui";

export function CreateApiTokenForm({
  action,
}: {
  action: (
    state: CreateApiTokenState,
    formData: FormData,
  ) => Promise<CreateApiTokenState>;
}) {
  const [state, formAction, pending] = useActionState(action, {});

  return (
    <div className="space-y-4">
      <form action={formAction} className="space-y-3">
        <label htmlFor="token-name" className="block">
          <span className="block text-xs font-medium uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
            Token name
          </span>
          <Input
            id="token-name"
            className="mt-1.5"
            name="name"
            placeholder="e.g. ci-agent"
            required
            autoComplete="off"
          />
          <span className="mt-1.5 block text-xs text-neutral-500 dark:text-neutral-400">
            A label to recognise the token later.
          </span>
        </label>
        <Button type="submit" loading={pending} fullWidth>
          {pending ? "Creating…" : "Create token"}
        </Button>
      </form>

      {state.error ? (
        <p className="rounded-lg border border-error-200 bg-error-50 p-3 text-sm text-error-700 dark:border-error-900/60 dark:bg-error-900/20 dark:text-error-300">
          {state.error}
        </p>
      ) : null}

      {state.secret ? (
        <IssuedSecret key={state.secret} name={state.name ?? "token"} secret={state.secret} />
      ) : null}
    </div>
  );
}

function IssuedSecret({ name, secret }: { name: string; secret: string }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(secret);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="rounded-xl border border-success-200 bg-success-50 p-4 dark:border-success-900/60 dark:bg-success-900/20">
      <p className="text-sm font-semibold text-success-900 dark:text-success-100">
        Copy {name} now
      </p>
      <p className="mt-1 text-xs text-success-800 dark:text-success-200">
        This is the only time the full token is shown. Store it in your MCP client,
        not in the repository.
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <code className="min-w-0 flex-1 overflow-x-auto rounded-lg bg-white/70 px-3 py-2 font-mono text-xs text-neutral-900 dark:bg-neutral-950/60 dark:text-neutral-100">
          {secret}
        </code>
        <Button type="button" variant="outline" size="sm" onClick={copy}>
          {copied ? "Copied" : "Copy"}
        </Button>
      </div>
    </div>
  );
}
