import type * as Effect from "effect/Effect";
import { sha256Hex } from "../Sha256.ts";
import type { Step } from "./Step.ts";

/** What the configuration's run says of a step, one line each: `peal-host <status> <step>`. */
export type StepStatus = "ok" | "drift" | "changed" | "scheduled" | "failed";

/** How a run goes: `check` reads only, `apply` changes what a check refuses. */
export type RunMode = "check" | "apply";

/** Where a detached step's change waits for its unit, and the unit's prefix. */
const detachedFolder = "/var/lib/peal-host";

/**
 * The script the server runs as root (`sudo -n /bin/sh -s -- <mode>`), its
 * text read whole from standard input before anything runs: it is one
 * function, which the shell parses entire, and every command it runs
 * reads from `/dev/null`, so none can eat the rest of the script.
 *
 * Each step: its check; when it passes, `ok`. Otherwise, in `check` mode,
 * `drift`; in `apply` mode, the change, then the check again, `changed`
 * (or `failed`, and the run stops). A detached step's change is written to
 * a file and run by a transient unit 15 seconds later, `scheduled`, once
 * this run has returned. POSIX shell: the servers run it with dash.
 */
export const hostScript = (steps: ReadonlyArray<Step>): string => {
  const names = new Set<string>();
  for (const step of steps) {
    if (!/^[a-z0-9][a-z0-9-]*$/u.test(step.name))
      throw new Error(`The step "${step.name}" is not named in lower case, digits and dashes.`);
    if (names.has(step.name)) throw new Error(`Two steps are named "${step.name}".`);
    names.add(step.name);
  }
  const body = steps.flatMap((step, index) => {
    const check = `check_${index}`;
    const apply = `apply_${index}`;
    const run =
      step.detached === true
        ? [
            `    install -d -m 700 ${detachedFolder}`,
            `    cat > ${detachedFolder}/${step.name}.sh <<'PEAL_HOST_STEP'`,
            "set -e",
            ". /etc/os-release",
            'codename="$VERSION_CODENAME"',
            'docker_suffix="~ubuntu.${VERSION_ID}~${VERSION_CODENAME}"',
            "export DEBIAN_FRONTEND=noninteractive",
            step.apply,
            "PEAL_HOST_STEP",
            `    if systemd-run --quiet --collect --unit="peal-host-${step.name}-$(date +%s)" --on-active=15 /bin/sh ${detachedFolder}/${step.name}.sh; then`,
            `      echo "peal-host scheduled ${step.name}"`,
            "    else",
            `      echo "peal-host failed ${step.name}"; exit 1`,
            "    fi",
          ]
        : [
            `    if ( set -e; ${apply} ) 1>&2 && ${check} >/dev/null 2>&1; then`,
            `      echo "peal-host changed ${step.name}"`,
            "    else",
            `      echo "peal-host failed ${step.name}"; exit 1`,
            "    fi",
          ];
    return [
      `  ${check}() { ${step.check}; }`,
      `  ${apply}() { ${step.apply}; }`,
      `  if ${check} >/dev/null 2>&1; then`,
      `    echo "peal-host ok ${step.name}"`,
      '  elif [ "$mode" = check ]; then',
      `    echo "peal-host drift ${step.name}"`,
      "  else",
      ...run,
      "  fi",
    ];
  });
  return [
    "peal_host() {",
    "  exec </dev/null",
    '  mode="$1"',
    '  case "$mode" in check|apply) ;; *) echo "peal-host: mode is check or apply" >&2; exit 2;; esac',
    "  . /etc/os-release",
    '  codename="$VERSION_CODENAME"',
    '  docker_suffix="~ubuntu.${VERSION_ID}~${VERSION_CODENAME}"',
    "  export DEBIAN_FRONTEND=noninteractive",
    ...body,
    "}",
    'peal_host "$@"',
    "",
  ].join("\n");
};

/** A configuration's digest: its steps, in order. Another digest is another configuration to apply. */
export const digestOf = (steps: ReadonlyArray<Step>): Effect.Effect<string> =>
  sha256Hex(JSON.stringify(steps));

const stepStatuses: ReadonlyArray<StepStatus> = ["ok", "drift", "changed", "scheduled", "failed"];

/** Each step's status, from a run's output; lines that are not the script's are left out. */
export const statusesOf = (
  output: string,
): ReadonlyArray<{ readonly status: StepStatus; readonly step: string }> =>
  output.split("\n").flatMap((line) => {
    const [prefix, word, step, ...rest] = line.trim().split(" ");
    const status = stepStatuses.find((known) => known === word);
    return prefix === "peal-host" && status !== undefined && step !== undefined && rest.length === 0
      ? [{ status, step }]
      : [];
  });

/** Step names the configuration asked for that did not report a status. */
export const missingSteps = (
  steps: ReadonlyArray<Step>,
  statuses: ReadonlyArray<{ readonly status: StepStatus; readonly step: string }>,
): ReadonlyArray<string> => {
  const reported = new Set(statuses.map(({ step }) => step));
  return steps
    .values()
    .map(({ name }) => name)
    .filter((name) => !reported.has(name))
    .toArray();
};
