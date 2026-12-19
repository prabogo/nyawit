import type {
  E2eFlow,
  E2eFlowCandidates,
  E2eFlowStepKind,
} from "@/lib/flow-api";
import { E2E_FLOW_FORM_FIELDS } from "@/lib/flows";
import { Field, SelectInput, TextArea, TextInput } from "./management";
import { SubmitButton } from "./submit-button";
import { FlowStepEditor } from "./flow-step-editor";
import { EnvironmentEnvEditor } from "./environment-env-editor";
import { DEFAULT_ENVIRONMENTS, type Environment } from "@/lib/environment";
import {
  DEFAULT_STAGE,
  stageDescription,
  stageOptions,
} from "@/lib/stage";

export function FlowForm({
  action,
  flow,
  environments,
  candidates,
  redirectTo,
  submitLabel,
}: {
  action: (formData: FormData) => Promise<void>;
  flow?: E2eFlow;
  environments?: readonly Environment[];
  candidates: E2eFlowCandidates;
  redirectTo: string;
  submitLabel: string;
}) {
  const environmentOptions = environments ?? DEFAULT_ENVIRONMENTS;
  const initialSteps: readonly {
    kind: E2eFlowStepKind;
    suiteId: string | null;
    specId: string | null;
    nameOverride: string | null;
    delaySeconds: number;
  }[] =
    flow?.steps.map((step) => ({
      kind: step.kind,
      suiteId: step.suiteId,
      specId: step.specId,
      nameOverride: step.nameOverride,
      delaySeconds: step.delaySeconds,
    })) ?? [];

  return (
    <form action={action} className="space-y-6">
      {flow ? <input type="hidden" name="flowId" value={flow.id} /> : null}
      <input type="hidden" name="redirectTo" value={redirectTo} />

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Key" size="md" hint="Unique short handle, e.g. my-flow.">
          <TextInput
            name="key"
            size="lg"
            defaultValue={flow?.key}
            placeholder="Key"
            required
          />
        </Field>
        <Field label="Name" size="md" hint="Shown in the portal, e.g. My flow.">
          <TextInput
            name="name"
            size="lg"
            defaultValue={flow?.name}
            placeholder="Name"
            required
          />
        </Field>
      </div>

      <Field label="Description" size="md">
        <TextArea
          name="description"
          size="lg"
          rows={2}
          defaultValue={flow?.description}
          placeholder="Optional notes."
        />
      </Field>

      <Field
        label="Stage"
        size="md"
        hint={stageDescription(flow?.stage ?? DEFAULT_STAGE)}
      >
        <SelectInput
          name={E2E_FLOW_FORM_FIELDS.stage}
          options={stageOptions()}
          defaultValue={flow?.stage ?? DEFAULT_STAGE}
          searchPlaceholder="Search stages…"
        />
      </Field>

      <EnvironmentEnvEditor
        name={E2E_FLOW_FORM_FIELDS.env}
        perEnvironmentName={E2E_FLOW_FORM_FIELDS.envByEnvironmentPrefix.slice(0, -1)}
        environments={environmentOptions}
        label="Flow env"
        hint="Wins over every step's spec env and suite env. A dynamic token is resolved once for the whole flow."
        defaultValue={flow?.env}
        defaultByEnvironment={flow?.envByEnvironment}
        placeholderKey="KEY"
        placeholderValue="value"
        addLabel="Add variable"
      />

      <FlowStepEditor candidates={candidates} initialSteps={initialSteps} />

      <SubmitButton>{submitLabel}</SubmitButton>
    </form>
  );
}
