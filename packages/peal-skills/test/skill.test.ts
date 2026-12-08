// The skill and the plugin name only what exists: every `peal` command and
// flag in the skill's code blocks is in the command line's help
// (peal-cli/out/help.txt), every curl call is an operation of the public
// API (peal-contract/out/openapi.json), every error code it lists is one
// the API answers, every MCP tool it names is one the server offers
// (peal-mcp/out/tools.json), and the three manifests say the same.
import { describe, expect, it } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { Schema } from "effect";

const root = path.join(import.meta.dirname, "..");
const packages = path.join(root, "..");

const read = (file: string): string => readFileSync(file, "utf-8");

const decodeFile =
  <A>(schema: Schema.Codec<A, unknown>) =>
  (file: string): A =>
    Schema.decodeUnknownSync(Schema.fromJsonString(schema))(read(file));

const OpenApiSchema = Schema.Struct({
  paths: Schema.Record(
    Schema.String,
    Schema.Record(Schema.String, Schema.Unknown)
  ),
});

const ToolsSchema = Schema.Array(Schema.Struct({ name: Schema.String }));
const ManifestSchema = Schema.Record(Schema.String, Schema.Unknown);

const skill = path.join(root, "skills", "peal");

const skillFiles = [
  path.join(skill, "SKILL.md"),
  ...readdirSync(path.join(skill, "references"))
    .filter((file) => file.endsWith(".md"))
    .map((file) => path.join(skill, "references", file)),
];

const texts = skillFiles.map((file) => ({
  file: path.relative(root, file),
  text: read(file),
}));

const fence =
  /^(?<ticks>`{3,})(?<language>[\w-]*)[^\n]*\n(?<body>[\s\S]*?)^\k<ticks>[^\S\n]*$/gmu;

const shellBlocks = texts.flatMap(({ file, text }) =>
  [...text.matchAll(fence)].flatMap((match) =>
    ["bash", "sh", "shell", ""].includes(match.groups?.["language"] ?? "")
      ? [{ body: match.groups?.["body"] ?? "", file }]
      : []
  )
);

const lines = (body: string): readonly string[] =>
  body.replaceAll("\\\n", " ").split("\n");

// The command line's commands, each with the flags its help lists.
const cliCommands = (): ReadonlyMap<string, ReadonlySet<string>> => {
  const help = read(path.join(packages, "peal-cli", "out", "help.txt"));
  const commands = new Map<string, ReadonlySet<string>>();

  for (const section of help.split(/^\$ /mu).slice(1)) {
    const command = (section.split("\n")[0] ?? "")
      .replace(/\s+--help\s*$/u, "")
      .trim();

    const flags = new Set(
      [...section.matchAll(/^\s+(?<flag>--[\w-]+)/gmu)].map(
        (match) => match.groups?.["flag"] ?? ""
      )
    );

    flags.add("--help");
    commands.set(command, flags);
  }

  return commands;
};

const openApiFile = path.join(packages, "peal-contract", "out", "openapi.json");
const openApi = decodeFile(OpenApiSchema)(openApiFile);

const operations = Object.entries(openApi.paths).flatMap(([template, item]) =>
  Object.keys(item)
    .filter((method) =>
      ["get", "put", "post", "delete", "patch"].includes(method)
    )
    .map((method) => ({
      method: method.toUpperCase(),
      pattern: new RegExp(
        `^${template.replaceAll(/\{[^}]+\}/gu, "[^/]+")}$`,
        "u"
      ),
    }))
);

const snakeCase = (tag: string): string =>
  tag
    .replaceAll("OAuth", "Oauth")
    .replaceAll(/(?<lower>[a-z\d])(?<upper>[A-Z])/gu, "$<lower>_$<upper>")
    .replaceAll(/(?<acronym>[A-Z]+)(?<word>[A-Z][a-z])/gu, "$<acronym>_$<word>")
    .toLowerCase();

// The codes the API answers: each declared error's, and the general ones
// the contract lists (`ErrorCodes.ts`) or falls back to (`ErrorCatalogue.ts`).
const errorCodes = (): ReadonlySet<string> => {
  const document = JSON.stringify(JSON.parse(read(openApiFile)));

  const declared = [
    ...document.matchAll(
      /"_tag":\{"type":"string","enum":\["(?<tag>[A-Z]\w+)"\]/gu
    ),
  ].map((match) => match.groups?.["tag"] ?? "");

  const general = ["ErrorCodes.ts", "ErrorCatalogue.ts"].flatMap((file) =>
    [
      ...read(path.join(packages, "peal-contract", "src", file)).matchAll(
        /tag: "(?<tag>[A-Z]\w+)"/gu
      ),
    ].map((match) => match.groups?.["tag"] ?? "")
  );

  return new Set([...declared, ...general].map(snakeCase));
};

const tools = new Set(
  decodeFile(ToolsSchema)(
    path.join(packages, "peal-mcp", "out", "tools.json")
  ).map(({ name }) => name)
);

// A tool's name as the server gives it: `<domain>_<Name>_<send|get|ask>`.
const toolName = /\b[a-z][a-z-]*_[A-Z]\w*_(?:send|get|ask)\b/gu;

describe("the peal skill", () => {
  it("runs only the command line's commands, with their own flags", () => {
    const commands = cliCommands();

    const calls = shellBlocks.flatMap(({ body, file }) =>
      lines(body)
        .map((line) => line.replace(/^\s*\$\s+/u, "").trim())
        .filter((line) => /^peal(?:\s|$)/u.test(line))
        .map((line) => ({ file, line }))
    );

    expect(calls.length).toBeGreaterThan(10);
    expect(
      calls.flatMap(({ file, line }) => {
        const words = line.split(/\s+/u);
        const command: string[] = [];

        for (const word of words) {
          if (!/^[a-z][\w-]*$/u.test(word)) {
            break;
          }

          command.push(word);
        }

        const known = commands.get(command.join(" "));

        if (known === undefined) {
          return [`${file}: no command in ${line}`];
        }

        return words
          .filter((word) => word.startsWith("--"))
          .map((word) => word.split("=")[0] ?? word)
          .filter((flag) => !known.has(flag))
          .map((flag) => `${file}: ${command.join(" ")} has no ${flag}`);
      })
    ).toEqual([]);
  });

  it("calls with curl only the public API's operations", () => {
    const calls = shellBlocks.flatMap(({ body, file }) =>
      lines(body)
        .filter((line) => /(?:^|\s)curl\s/u.test(line))
        .flatMap((line) => {
          const url = /\/api\/v1\/[^\s"'?#]*/u.exec(line)?.[0];

          const method =
            /-X\s+(?<method>[A-Z]+)/u.exec(line)?.groups?.["method"] ??
            (/\s(?:-d|--json)\s/u.test(line) ? "POST" : "GET");

          return url === undefined ? [] : [{ file, line, method, url }];
        })
    );

    expect(calls.length).toBeGreaterThan(30);
    expect(
      calls.flatMap(({ file, method, url }) =>
        operations.some(
          (operation) =>
            operation.method === method && operation.pattern.test(url)
        )
          ? []
          : [`${file}: ${method} ${url}`]
      )
    ).toEqual([]);
  });

  it("puts the key on a line of its own, never beside curl", () => {
    expect(
      shellBlocks.flatMap(({ body, file }) =>
        body
          .split("\n")
          .filter(
            (line) =>
              /\bcurl\b/u.test(line) &&
              /\$\{?\w*(?:KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL)\b/u.test(line)
          )
          .map((line) => `${file}: ${line}`)
      )
    ).toEqual([]);
  });

  it("lists only the error codes the API answers", () => {
    const codes = errorCodes();

    const skillText =
      texts.find(({ file }) => file.endsWith("SKILL.md"))?.text ?? "";

    const table =
      skillText.split("### Error codes")[1]?.split("\n## ")[0] ?? "";

    const listed = [...table.matchAll(/^\| `(?<code>[a-z_]+)`/gmu)].map(
      (match) => match.groups?.["code"] ?? ""
    );

    expect(listed.length).toBeGreaterThan(10);
    expect(listed.filter((code) => !codes.has(code))).toEqual([]);
  });

  it("names only the MCP tools the server offers", () => {
    const pluginText = read(path.join(root, "plugin.json"));

    const named = [
      ...texts.flatMap(({ file, text }) =>
        [...text.matchAll(toolName)].map((match) => ({ file, tool: match[0] }))
      ),
      ...[...pluginText.matchAll(/"tools_triggered": \[(?<list>[^\]]*)\]/gu)]
        .flatMap((match) =>
          [
            ...(match.groups?.["list"] ?? "").matchAll(/"(?<tool>[^"]+)"/gu),
          ].map((tool) => tool.groups?.["tool"] ?? "")
        )
        .map((tool) => ({ file: "plugin.json", tool })),
    ];

    expect(named.length).toBeGreaterThan(5);
    expect(
      named.flatMap(({ file, tool }) =>
        tools.has(tool) || tool.includes("*") ? [] : [`${file}: ${tool}`]
      )
    ).toEqual([]);
  });

  // ClawHub's audit (ClawScan, SkillSpector) flags any capability the
  // description leaves out, any environment variable the frontmatter does
  // not declare, and `curl -d` bodies as possible exfiltration.
  it("declares what it does and needs the way ClawHub's audit reads it", () => {
    const skillText =
      texts.find(({ file }) => file.endsWith("SKILL.md"))?.text ?? "";

    const frontmatter =
      /^---\n(?<block>[\s\S]*?)\n---\n/u.exec(skillText)?.groups?.["block"] ??
      "";

    const description =
      /^description:[ \t]*(?<value>.+)$/mu.exec(frontmatter)?.groups?.[
        "value"
      ] ?? "";

    expect(description.length).toBeLessThanOrEqual(1024);

    for (const capability of [
      "deletes media",
      "disconnects social accounts",
      "revokes connect links",
      "deletes posts",
      "approves or rejects",
      "deletes webhook endpoints",
      "privately answers",
      "hides and deletes comments",
      "direct messages",
      "pauses automations",
      "default link settings",
      "pauses and stops paid post boosts",
      "spend",
    ]) {
      expect(description).toContain(capability);
    }

    expect(frontmatter).toMatch(/^ {2}openclaw:$/mu);

    const used = new Set(
      texts.flatMap(({ text }) =>
        [...text.matchAll(/\$\{?(?<name>[A-Z][A-Z_]{2,})\b/gu)].map(
          (match) => match.groups?.["name"] ?? ""
        )
      )
    );

    expect(
      [...used].filter(
        (name) => !new RegExp(`^ +- name: ${name}$`, "mu").test(frontmatter)
      )
    ).toEqual([]);

    expect(
      shellBlocks.flatMap(({ body, file }) =>
        lines(body)
          .filter(
            (line) =>
              /\bcurl\b/u.test(line) &&
              /\s(?:-d|--data(?:-raw|-binary)?)\s/u.test(line)
          )
          .map((line) => `${file}: ${line}`)
      )
    ).toEqual([]);
  });

  it("keeps skills/peal/SKILL.md concise (<= 500 lines) and includes a LICENSE in every skill folder", () => {
    const skillText =
      texts.find(({ file }) => file.endsWith("SKILL.md"))?.text ?? "";

    expect(skillText.split("\n").length).toBeLessThanOrEqual(500);

    const skillDirs = readdirSync(path.join(root, "skills"), {
      withFileTypes: true,
    })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);

    expect(skillDirs.length).toBeGreaterThan(0);

    for (const dir of skillDirs) {
      expect(
        existsSync(path.join(root, "skills", dir, "LICENSE")),
        `Missing LICENSE in skills/${dir}`
      ).toBe(true);
    }
  });

  it("ships a valid PNG icon under assets/icon.png and skills/*/assets/icon.png (<=512 KB, <=2048px)", () => {
    for (const iconPath of [
      path.join(root, "assets", "icon.png"),
      path.join(root, "skills", "peal", "assets", "icon.png"),
    ]) {
      const bytes = readFileSync(iconPath);

      // PNG signature: 89 50 4E 47 0D 0A 1A 0A, IHDR width/height at offsets 16..24.
      expect([...bytes.subarray(0, 8)]).toStrictEqual([
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
      ]);
      expect(bytes.byteLength).toBeLessThanOrEqual(512 * 1024);
      const width = bytes.readUInt32BE(16);
      const height = bytes.readUInt32BE(20);
      expect(width).toBeGreaterThan(0);
      expect(width).toBeLessThanOrEqual(2048);
      expect(height).toBeGreaterThan(0);
      expect(height).toBeLessThanOrEqual(2048);
    }

    // OpenAI Codex agents/openai.yaml enforces 25–64 char short_description and ./assets/ relative icon paths.
    const openaiYaml = read(path.join(skill, "agents", "openai.yaml"));

    const shortDescription =
      /short_description:\s*"(?<value>[^"]+)"/u.exec(openaiYaml)?.groups?.[
        "value"
      ] ?? "";

    expect(shortDescription.length).toBeGreaterThanOrEqual(25);
    expect(shortDescription.length).toBeLessThanOrEqual(64);
    expect(openaiYaml).toContain('icon_small: "./assets/icon.png"');
    expect(openaiYaml).toContain('icon_large: "./assets/icon.png"');
  });
});

describe("the plugin's manifests", () => {
  const decodeManifest = decodeFile(ManifestSchema);

  const agentPlugin = decodeManifest(path.join(root, "plugin.json"));

  const claude = decodeManifest(
    path.join(root, ".claude-plugin", "plugin.json")
  );

  const cursor = decodeManifest(
    path.join(root, ".cursor-plugin", "plugin.json")
  );

  const codex = decodeManifest(path.join(root, ".codex-plugin", "plugin.json"));

  it("say the same name, version, description and licence across all four manifests", () => {
    for (const manifest of [claude, cursor, codex]) {
      for (const field of ["name", "version", "description", "license"]) {
        expect(manifest[field]).toEqual(agentPlugin[field]);
      }
    }

    expect(String(agentPlugin["description"])).not.toContain(
      "boosts posts as ads"
    );
  });

  it("connect to Peal Cloud's MCP endpoint alone", () => {
    const endpoint = "https://app.peal.social/api/mcp";

    const urls = [
      read(path.join(root, "mcp.json")),
      read(path.join(root, ".mcp.json")),
    ].flatMap((text) =>
      [...text.matchAll(/"url": "(?<url>[^"]+)"/gu)].map(
        (match) => match.groups?.["url"] ?? ""
      )
    );

    expect(urls).toEqual([endpoint, endpoint]);
    expect(cursor["mcpServers"]).toBe("./.mcp.json");
    expect(codex["mcpServers"]).toBe("./.mcp.json");
  });

  it("keeps server.json aligned with the plugin version and MCP Registry rules", () => {
    const server = decodeManifest(path.join(root, "server.json"));

    expect(server["name"]).toBe("io.github.peal-social/peal");
    expect(server["version"]).toBe(agentPlugin["version"]);
    expect(String(server["description"]).length).toBeGreaterThan(0);
    expect(String(server["description"]).length).toBeLessThanOrEqual(100);
    expect(server["remotes"]).toEqual([
      {
        type: "streamable-http",
        url: "https://app.peal.social/api/mcp",
      },
    ]);
  });
});
