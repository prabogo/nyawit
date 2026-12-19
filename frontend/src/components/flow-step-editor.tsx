"use client";

import Link from "next/link";
import { useState } from "react";

import { DEFAULT_FLOW_STEP_DELAY_SECONDS, E2E_FLOW_FORM_FIELDS } from "@/lib/flows";
import type { E2eFlowCandidates, E2eFlowStepKind } from "@/lib/flow-api";
import { Button, Input } from "./ui";
import { Combobox } from "./combobox";
import { Notice } from "./management";

export function FlowStepEditor({
  candidates,
  initialSteps,
}: {
  candidates: E2eFlowCandidates;
  initialSteps?: readonly {
    kind: E2eFlowStepKind;
    suiteId?: string | null;
    specId: string | null;
    nameOverride: string | null;
    delaySeconds?: number;
  }[];
}) {
  const [rows, setRows] = useState<StepDraft[]>(() =>
    initialSteps && initialSteps.length > 0
      ? initialSteps.map((step) => ({
          kind: step.kind,
          suiteId: resolveSuiteId(candidates, step.suiteId, step.specId),
          specId: step.specId ?? "",
          nameOverride: step.nameOverride ?? "",
          delaySeconds: String(
            step.delaySeconds ?? DEFAULT_FLOW_STEP_DELAY_SECONDS,
          ),
        }))
      : [emptyRow(0)],
  );

  function update(index: number, patch: Partial<StepDraft>) {
    setRows((current) =>
      current.map((row, position) => (position === index ? { ...row, ...patch } : row)),
    );
  }

  function changeSuite(index: number, suiteId: string) {
    update(index, { suiteId, specId: "" });
  }

  function move(index: number, direction: -1 | 1) {
    setRows((current) => {
      const target = index + direction;
      if (target < 0 || target >= current.length) {
        return current;
      }
      const next = [...current];
      const [row] = next.splice(index, 1);
      next.splice(target, 0, row);
      return next;
    });
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-sm font-semibold text-neutral-700 dark:text-neutral-200">
            Steps
          </p>
          <p className="mt-1 text-sm text-neutral-500 dark:text-neutral-400">
            Runs top to bottom, stopping at the first step that does not pass.
            Each step after the first waits its own delay before running.
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          onClick={() => setRows((current) => [...current, emptyRow()])}
        >
          Add step
        </Button>
      </div>

      <ol className="space-y-2">
        {rows.map((row, index) => {
          const suiteSpecs = candidates.specs.filter(
            (option) => option.suiteId === row.suiteId,
          );

          return (
            <li
              key={index}
              className="rounded-xl border border-neutral-200 bg-white p-3 dark:border-neutral-800 dark:bg-neutral-900"
            >
              <input
                type="hidden"
                name={E2E_FLOW_FORM_FIELDS.stepKind}
                value={row.kind}
              />
              <input
                type="hidden"
                name={E2E_FLOW_FORM_FIELDS.stepSuiteId}
                value={row.suiteId}
              />
              <input
                type="hidden"
                name={E2E_FLOW_FORM_FIELDS.stepSpecId}
                value={row.specId}
              />

              <div className="flex flex-wrap items-start gap-2">
                <span className="w-6 pt-7 text-center text-sm font-semibold tabular-nums text-neutral-500 dark:text-neutral-400">
                  {index + 1}
                </span>

                <div className="min-w-0 flex-1">
                  <div className="grid min-w-0 gap-3 sm:grid-cols-2">
                    <div className="min-w-0">
                      <label className="text-sm font-semibold text-neutral-700 dark:text-neutral-300">
                        Suite
                      </label>
                      <Combobox
                        options={candidates.suites.map((option) => ({
                          value: option.id,
                          label: `${option.name} — ${option.key}`,
                        }))}
                        value={row.suiteId}
                        onChange={(next) => changeSuite(index, next)}
                        ariaLabel={`Step ${index + 1} suite`}
                        searchPlaceholder="Search suites…"
                        size="lg"
                        className="mt-1.5"
                      />
                    </div>

                    <div className="min-w-0">
                      <label className="text-sm font-semibold text-neutral-700 dark:text-neutral-300">
                        Spec
                      </label>
                      {row.suiteId ? (
                        suiteSpecs.length > 0 ? (
                          <Combobox
                            options={suiteSpecs.map((option) => ({
                              value: option.id,
                              label: `${option.name} — ${option.target}`,
                            }))}
                            value={row.specId}
                            onChange={(next) => update(index, { specId: next })}
                            ariaLabel={`Step ${index + 1} spec`}
                            searchPlaceholder="Search specs…"
                            size="lg"
                            className="mt-1.5"
                          />
                        ) : (
                          <p className="mt-1.5 rounded-lg border border-dashed border-neutral-300 bg-neutral-50 px-3 py-2.5 text-sm text-neutral-500 dark:border-neutral-700 dark:bg-neutral-900/40 dark:text-neutral-400">
                            No specs in this suite.
                          </p>
                        )
                      ) : (
                        <p className="mt-1.5 rounded-lg border border-dashed border-neutral-300 bg-neutral-50 px-3 py-2.5 text-sm text-neutral-500 dark:border-neutral-700 dark:bg-neutral-900/40 dark:text-neutral-400">
                          Choose a suite first.
                        </p>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-1 pt-6">
                  <Button
                    type="button"
                    variant="ghost"
                    aria-label={`Move step ${index + 1} up`}
                    disabled={index === 0}
                    onClick={() => move(index, -1)}
                  >
                    ↑
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    aria-label={`Move step ${index + 1} down`}
                    disabled={index === rows.length - 1}
                    onClick={() => move(index, 1)}
                  >
                    ↓
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    aria-label={`Remove step ${index + 1}`}
                    disabled={rows.length === 1}
                    onClick={() =>
                      setRows((current) =>
                        current.filter((_, position) => position !== index),
                      )
                    }
                  >
                    ✕
                  </Button>
                </div>
              </div>

              <div className="mt-3 grid gap-3 pl-8 sm:grid-cols-2">
                <div className="flex flex-col gap-1.5">
                  <label className="text-sm font-semibold text-neutral-700 dark:text-neutral-300">
                    Label in this flow
                  </label>
                  <Input
                    name={E2E_FLOW_FORM_FIELDS.stepName}
                    size="lg"
                    value={row.nameOverride}
                    onChange={(event) =>
                      update(index, { nameOverride: event.target.value })
                    }
                    placeholder="Optional label"
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <label className="text-sm font-semibold text-neutral-700 dark:text-neutral-300">
                    Delay before step
                  </label>
                  <Input
                    name={E2E_FLOW_FORM_FIELDS.stepDelaySeconds}
                    type="number"
                    size="lg"
                    min={0}
                    max={600}
                    step={1}
                    value={row.delaySeconds}
                    onChange={(event) =>
                      update(index, { delaySeconds: event.target.value })
                    }
                    placeholder="Seconds"
                  />
                </div>
              </div>
            </li>
          );
        })}
      </ol>

      {candidates.specs.length === 0 ? (
        <Notice>
          No specs yet. Create a{" "}
          <Link
            href="/dashboard/specs/builder"
            className="font-medium underline underline-offset-2"
          >
            Spec
          </Link>{" "}
          first.
        </Notice>
      ) : null}
    </div>
  );
}

type StepDraft = {
  kind: E2eFlowStepKind;
  suiteId: string;
  specId: string;
  nameOverride: string;
  delaySeconds: string;
};

function emptyRow(delaySeconds = DEFAULT_FLOW_STEP_DELAY_SECONDS): StepDraft {
  return {
    kind: "spec",
    suiteId: "",
    specId: "",
    nameOverride: "",
    delaySeconds: String(delaySeconds),
  };
}

function resolveSuiteId(
  candidates: E2eFlowCandidates,
  suiteId: string | null | undefined,
  specId: string | null,
): string {
  if (suiteId) {
    return suiteId;
  }
  if (!specId) {
    return "";
  }
  return candidates.specs.find((spec) => spec.id === specId)?.suiteId ?? "";
}
