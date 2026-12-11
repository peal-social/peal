import type { HostFile } from "./Baseline.ts";

/** The folder of a file on the server: a POSIX path, whatever machine runs the deploy. */
const folderOf = (path: string): string => {
  const slash = path.lastIndexOf("/");
  if (slash === 0) return "/";
  return slash < 0 ? "." : path.slice(0, slash);
};

/**
 * One thing a server holds, as a shell check and the change that makes it
 * so. The configuration runs each check first and changes only what fails
 * it, then checks again: a second deploy finds every check passing and
 * changes nothing.
 */
export interface Step {
  /** Unique in a configuration: letters, digits and dashes. */
  readonly name: string;
  /** Shell that exits 0 when the server already holds it, and changes nothing. */
  readonly check: string;
  /** Shell that makes it so, run as root. */
  readonly apply: string;
  /**
   * Run a few seconds after the configuration has returned, in a unit of
   * its own (`systemd-run`): for a change that restarts what the deploy's
   * own SSH session rides (Docker, and with it the SSH tunnel's connector).
   * Its check passes once it has run; the next deploy confirms it.
   */
  readonly detached?: boolean;
}

/** Text as a shell word: single-quoted, any quote in it closed and escaped. */
export const quoted = (text: string): string => `'${text.replaceAll("'", `'"'"'`)}'`;

/** The command that prints a file's content, from base64, filled for the system's release where it names it. */
const contentOf = (file: HostFile): string => {
  const decoded = `printf '%s' ${quoted(Buffer.from(file.content, "utf8").toString("base64"))} | base64 -d`;
  return file.perRelease === true
    ? `${decoded} | sed -e "s/@DOCKER_SUFFIX@/$docker_suffix/g" -e "s/@CODENAME@/$codename/g"`
    : decoded;
};

/**
 * A file, byte for byte, with its mode and owner. A new content is
 * written beside the file, validated when `validate` names a command (with
 * `{}` for the new file's path), then moved over it; `after` runs once it
 * has changed (a reload, a restart).
 */
export const fileStep = (
  name: string,
  file: HostFile,
  options: { readonly validate?: string; readonly after?: string } = {},
): Step => {
  const path = quoted(file.path);
  const next = quoted(`${file.path}.peal-new`);
  return {
    name,
    check: [
      `${contentOf(file)} | cmp -s - ${path}`,
      `[ "$(stat -c '%a %U:%G' ${path})" = ${quoted(`${file.mode} ${file.owner}:${file.group}`)} ]`,
    ].join(" && "),
    apply: [
      `{ [ -d ${quoted(folderOf(file.path))} ] || install -d -m 755 ${quoted(folderOf(file.path))}; }`,
      `${contentOf(file)} > ${next}`,
      `chown ${quoted(`${file.owner}:${file.group}`)} ${next}`,
      `chmod ${file.mode} ${next}`,
      ...(options.validate === undefined ? [] : [options.validate.replaceAll("{}", next)]),
      `mv -f ${next} ${path}`,
      ...(options.after === undefined ? [] : [options.after]),
    ].join(" && "),
  };
};

/** A unit enabled at boot and running now. */
export const unitStep = (name: string, unit: string): Step => ({
  name,
  check: `systemctl is-enabled --quiet ${quoted(unit)} && systemctl is-active --quiet ${quoted(unit)}`,
  apply: `systemctl daemon-reload && systemctl enable --now ${quoted(unit)}`,
});

/**
 * A unit the system's image runs for nothing, masked and stopped, so that
 * nothing starts it again; one the server does not have passes. Masked
 * rather than removed: removing its package can take Ubuntu's metapackages,
 * whose other dependencies the unattended upgrades then remove.
 */
export const maskedStep = (unit: string): Step => {
  const present = `systemctl list-unit-files --no-legend ${quoted(unit)} 2>/dev/null | grep -q .`;
  return {
    name: `masked-${unit.toLowerCase().replaceAll(/[^a-z0-9]+/gu, "-")}`,
    check: `! ${present} || { [ "$(systemctl is-enabled ${quoted(unit)} 2>/dev/null)" = masked ] && ! systemctl is-active --quiet ${quoted(unit)}; }`,
    apply: `systemctl mask --now ${quoted(unit)}`,
  };
};

/** Packages installed, without what they only recommend. */
export const packagesStep = (name: string, packages: ReadonlyArray<string>): Step => ({
  name,
  check: packages
    .map(
      (name) =>
        `dpkg-query -W -f='\${Status}' ${quoted(name)} 2>/dev/null | grep -q 'install ok installed'`,
    )
    .join(" && "),
  apply: `apt-get update -q && DEBIAN_FRONTEND=noninteractive apt-get install -y -q --no-install-recommends ${packages.map(quoted).join(" ")}`,
});

/** Nothing of these paths left. */
export const absentStep = (name: string, paths: ReadonlyArray<string>, before = "true"): Step => ({
  name,
  check: paths.map((path) => `[ ! -e ${quoted(path)} ]`).join(" && "),
  apply: `{ ${before}; } && rm -rf ${paths.map(quoted).join(" ")} && systemctl daemon-reload`,
});
