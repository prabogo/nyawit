import type { ReactNode } from "react";


const CX = {
  suites: 127,
  specs: 367,
  flows: 607,
  runs: 847,
} as const;

const COL = {
  suites: 15,
  specs: 255,
  flows: 495,
  runs: 735,
} as const;

const BOX_W = 225;

const SURFACE = {
  suites: { dot: "fill-primary-500", label: "text-primary-700 dark:text-primary-300" },
  flow: { dot: "fill-accent-500", label: "text-accent-700 dark:text-accent-300" },
} as const;

function Panel({
  x,
  y,
  width,
  height,
  children,
  dashed = false,
}: {
  x: number;
  y: number;
  width: number;
  height: number;
  children?: ReactNode;
  dashed?: boolean;
}) {
  return (
    <g>
      <rect
        x={x}
        y={y}
        width={width}
        height={height}
        rx={10}
        className={
          dashed
            ? "fill-transparent stroke-neutral-300 dark:stroke-neutral-700"
            : "fill-white stroke-neutral-200 dark:fill-neutral-900 dark:stroke-neutral-800"
        }
        strokeWidth={1}
        strokeDasharray={dashed ? "4 4" : undefined}
      />
      {children}
    </g>
  );
}

function SurfaceDot({ x, y, tone }: { x: number; y: number; tone: keyof typeof SURFACE }) {
  return <circle cx={x} cy={y} r={3.5} className={SURFACE[tone].dot} />;
}

function Line({ x1, y1, x2, y2 }: { x1: number; y1: number; x2: number; y2: number }) {
  return (
    <line
      x1={x1}
      y1={y1}
      x2={x2}
      y2={y2}
      className="stroke-neutral-300 dark:stroke-neutral-600"
      strokeWidth={1.5}
      markerEnd="url(#dashboard-arrow)"
    />
  );
}

export function RunMechanismDiagram() {
  return (
    <svg
      viewBox="0 0 980 566"
      className="h-auto w-full"
      role="img"
      aria-labelledby="run-mechanism-title run-mechanism-desc"
    >
      <title id="run-mechanism-title">
        How suites, specs, flows and runs fit together
      </title>
      <desc id="run-mechanism-desc">
        A suite holds specs. A spec holds executable source. A flow points at
        ordered specs and runs them top to bottom. Pressing Run sends one blocking
        request to the run service, which merges env, fills dynamic tokens,
        snapshots the spec, executes it through the runner, and stores the
        verdict with its evidence.
      </desc>

      <defs>
        <marker
          id="dashboard-arrow"
          viewBox="0 0 8 8"
          refX="7"
          refY="4"
          markerWidth="7"
          markerHeight="7"
          orient="auto-start-reverse"
        >
          <path d="M0,0 L8,4 L0,8 z" className="fill-neutral-400 dark:fill-neutral-500" />
        </marker>
      </defs>

      <g fontSize={10} fontWeight={600} letterSpacing="0.08em">
        <text x={CX.suites} y={18} textAnchor="middle" className="fill-neutral-500">
          SUITES
        </text>
        <text x={CX.specs} y={18} textAnchor="middle" className="fill-neutral-500">
          SPECS
        </text>
        <text x={CX.flows} y={18} textAnchor="middle" className="fill-neutral-500">
          FLOWS
        </text>
        <text x={CX.runs} y={18} textAnchor="middle" className="fill-neutral-500">
          RUNS
        </text>
      </g>

      <Panel x={COL.suites} y={30} width={BOX_W} height={78}>
        <SurfaceDot x={COL.suites + 16} y={48} tone="suites" />
        <text
          x={COL.suites + 27}
          y={52}
          fontSize={13}
          fontWeight={600}
          className="fill-neutral-900 dark:fill-neutral-100"
        >
          Suite
        </text>
        <text x={COL.suites + 16} y={72} fontSize={11} className="fill-neutral-500">
          key · base URL · suite env
        </text>
        <text x={COL.suites + 16} y={92} fontSize={11} className="fill-neutral-400">
          one application
        </text>
      </Panel>

      <Panel x={COL.specs} y={30} width={BOX_W} height={78}>
        <text
          x={COL.specs + 16}
          y={52}
          fontSize={13}
          fontWeight={600}
          className="fill-neutral-900 dark:fill-neutral-100"
        >
          .spec.ts spec
        </text>
        <text x={COL.specs + 16} y={72} fontSize={11} className="fill-neutral-500">
          source lives in the row
        </text>
        <text x={COL.specs + 16} y={92} fontSize={11} className="fill-neutral-400">
          versioned · spec env
        </text>
      </Panel>

      <Panel x={COL.flows} y={30} width={BOX_W} height={172}>
        <SurfaceDot x={COL.flows + 16} y={48} tone="flow" />
        <text
          x={COL.flows + 27}
          y={52}
          fontSize={13}
          fontWeight={600}
          className="fill-neutral-900 dark:fill-neutral-100"
        >
          Flow
        </text>
        <text x={COL.flows + 16} y={72} fontSize={11} className="fill-neutral-500">
          ordered steps · flow env
        </text>

        <rect
          x={COL.flows + 16}
          y={84}
          width={BOX_W - 32}
          height={24}
          rx={6}
          className="fill-primary-50 dark:fill-primary-900/40"
        />
        <text
          x={COL.flows + 26}
          y={100}
          fontSize={10.5}
          className="fill-primary-800 dark:fill-primary-200"
        >
          1 · Spec
        </text>

        <rect
          x={COL.flows + 16}
          y={114}
          width={BOX_W - 32}
          height={24}
          rx={6}
          className="fill-primary-50 dark:fill-primary-900/40"
        />
        <text
          x={COL.flows + 26}
          y={130}
          fontSize={10.5}
          className="fill-primary-800 dark:fill-primary-200"
        >
          2 · Spec
        </text>

        <text x={COL.flows + 16} y={160} fontSize={11} className="fill-neutral-400">
          top to bottom, one shared env
        </text>
        <text x={COL.flows + 16} y={178} fontSize={11} className="fill-neutral-400">
          stops at the first step that fails
        </text>
      </Panel>

      <Panel x={COL.runs} y={30} width={BOX_W} height={46}>
        <text
          x={COL.runs + 16}
          y={58}
          fontSize={12}
          fontWeight={600}
          className="fill-neutral-900 dark:fill-neutral-100"
        >
          Run
        </text>
        <text x={COL.runs + 130} y={58} fontSize={10.5} className="fill-neutral-500">
          per-test evidence
        </text>
      </Panel>

      <Panel x={COL.runs} y={92} width={BOX_W} height={48}>
        <text
          x={COL.runs + 16}
          y={114}
          fontSize={12}
          fontWeight={600}
          className="fill-neutral-900 dark:fill-neutral-100"
        >
          Flow run
        </text>
        <text x={COL.runs + 16} y={131} fontSize={10.5} className="fill-neutral-500">
          one row per step, linked
        </text>
      </Panel>

      <Line x1={COL.suites + BOX_W} y1={69} x2={COL.specs - 1} y2={69} />
      <Line x1={COL.specs + BOX_W} y1={69} x2={COL.flows - 1} y2={92} />

      <path
        d={`M${COL.flows + BOX_W},53 H${COL.flows + BOX_W + 12} V53 H${COL.runs - 1}`}
        fill="none"
        strokeWidth={1.5}
        className="stroke-neutral-300 dark:stroke-neutral-600"
        markerEnd="url(#dashboard-arrow)"
      />
      <Line x1={COL.flows + BOX_W} y1={116} x2={COL.runs - 1} y2={116} />

      <text
        x={COL.flows + BOX_W + 16}
        y={212}
        fontSize={10.5}
        className="fill-neutral-400"
      >
        a flow run also writes the run above it
      </text>

      <line
        x1={15}
        y1={244}
        x2={965}
        y2={244}
        className="stroke-neutral-200 dark:stroke-neutral-800"
      />

      <text
        x={15}
        y={272}
        fontSize={11}
        fontWeight={600}
        className="fill-neutral-700 dark:fill-neutral-300"
      >
        Which env wins
      </text>

      {[
        { x: 150, label: "Suite env", hint: "lowest" },
        { x: 330, label: "Spec env", hint: "overrides the suite" },
        { x: 510, label: "Flow env", hint: "highest stored" },
      ].map((layer, index) => (
        <g key={layer.label}>
          <rect
            x={layer.x}
            y={256}
            width={150}
            height={34}
            rx={8}
            className="fill-neutral-50 stroke-neutral-200 dark:fill-neutral-800/60 dark:stroke-neutral-700"
            strokeWidth={1}
          />
          <text
            x={layer.x + 12}
            y={271}
            fontSize={11.5}
            fontWeight={600}
            className="fill-neutral-800 dark:fill-neutral-200"
          >
            {layer.label}
          </text>
          <text x={layer.x + 12} y={284} fontSize={9.5} className="fill-neutral-500">
            {layer.hint}
          </text>
          {index < 2 ? (
            <Line x1={layer.x + 152} y1={273} x2={layer.x + 176} y2={273} />
          ) : null}
        </g>
      ))}

      <text x={690} y={271} fontSize={10.5} className="fill-neutral-500">
        A per-run override sits above all three.
      </text>
      <text x={690} y={286} fontSize={10.5} className="fill-neutral-400">
        A missing key errors the run — never an empty string.
      </text>

      <line
        x1={15}
        y1={316}
        x2={965}
        y2={316}
        className="stroke-neutral-200 dark:stroke-neutral-800"
      />

      <text
        x={15}
        y={344}
        fontSize={11}
        fontWeight={600}
        className="fill-neutral-700 dark:fill-neutral-300"
      >
        What pressing Run does
      </text>

      {[
        {
          x: 15,
          title: "Press Run",
          lines: ["spec page or flow page", "one button per spec"],
        },
        {
          x: 213,
          title: "POST …/run",
          lines: ["queued when runner is busy", "answers with the run"],
        },
        {
          x: 411,
          title: "Run service",
          lines: ["merge env · fill {{tokens}}", "snapshot the spec"],
        },
        {
          x: 609,
          title: "Execute",
          lines: ["Runner (Chromium)", "one spec per step"],
        },
        {
          x: 807,
          title: "Record",
          lines: ["verdict + evidence", "linked from the run"],
        },
      ].map((step, index) => (
        <g key={step.title}>
          <Panel x={step.x} y={360} width={158} height={78}>
            <circle
              cx={step.x + 16}
              cy={376}
              r={8}
              className="fill-neutral-100 dark:fill-neutral-800"
            />
            <text
              x={step.x + 16}
              y={379.5}
              fontSize={9.5}
              fontWeight={700}
              textAnchor="middle"
              className="fill-neutral-600 dark:fill-neutral-300"
            >
              {index + 1}
            </text>
            <text
              x={step.x + 30}
              y={380}
              fontSize={12}
              fontWeight={600}
              className="fill-neutral-900 dark:fill-neutral-100"
            >
              {step.title}
            </text>
            <text x={step.x + 14} y={402} fontSize={10} className="fill-neutral-500">
              {step.lines[0]}
            </text>
            <text x={step.x + 14} y={418} fontSize={10} className="fill-neutral-500">
              {step.lines[1]}
            </text>
          </Panel>
          {index < 4 ? (
            <Line x1={step.x + 160} y1={399} x2={step.x + 195} y2={399} />
          ) : null}
        </g>
      ))}

      <path
        d="M688,438 V468 H878 V438"
        fill="none"
        strokeWidth={1.5}
        className="stroke-neutral-300 dark:stroke-neutral-600"
        markerEnd="url(#dashboard-arrow)"
      />
      <text x={783} y={486} fontSize={10} textAnchor="middle" className="fill-neutral-400">
        every failure is still a stored run
      </text>

      <text x={15} y={520} fontSize={10.5} className="fill-neutral-500">
        A spec can also be run on its own — same route, minus the flow. A flow that
        cannot execute records “not executable”, never a pass.
      </text>
      <text x={15} y={538} fontSize={10.5} className="fill-neutral-400">
        Statuses: passed · failed (the app) · errored (the harness) · not executed
        (the deployment).
      </text>
    </svg>
  );
}
