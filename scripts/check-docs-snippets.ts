// Extracts and validates fenced TypeScript and Python code blocks across
// packages/site/src/content/{docs,blog,changelog}/**/*.mdx.
//
// Usage: bun scripts/check-docs-snippets.ts [--content-dir <dir>]
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { Glob } from "bun";

export type SnippetLanguage = "typescript" | "python";

export interface ExtractedSnippet {
  readonly code: string;
  readonly file: string;
  readonly info: string;
  readonly lang: SnippetLanguage;
  readonly skipped: boolean;
  readonly startLine: number;
}

export interface SnippetViolation {
  readonly file: string;
  readonly lang: SnippetLanguage;
  readonly line: number;
  readonly message: string;
  readonly rule: string;
}

export interface DocsSnippetsCheckOptions {
  readonly contentDir?: string;
  readonly pythonBin?: string | null;
}

export interface DocsSnippetsCheckResult {
  readonly checkedFiles: number;
  readonly checkedSnippets: number;
  readonly skippedSnippets: number;
  readonly violations: readonly SnippetViolation[];
}

const CONTENT_SUBDIRS = ["docs", "blog", "changelog"] as const;

const TS_LANG_TOKENS = new Set(["ts", "typescript", "mts", "cts"]);
const PY_LANG_TOKENS = new Set(["py", "python"]);

const FENCE_OPEN_RE = /^(?<indent>[ \t]*)(?<fence>`{3,}|~{3,})(?<info>.*)$/u;
const OPT_OUT_TOKEN_RE = /(?:^|[\s,{])(?:no-check|pseudo)(?:$|[\s,}])/iu;

const ABORT_CONTROLLER_DECL_RE =
  /\b(?:const|let|var)\s+(?<name>[A-Za-z_$][A-Za-z0-9_$]*)\s*=\s*new\s+AbortController\s*\(/gu;

const PEAL_CLIENT_DECL_RE =
  /\b(?:const|let|var)\s+(?<name>[A-Za-z_$][A-Za-z0-9_$]*)\s*=\s*new\s+PealClient\s*\(/gu;

const PEAL_CLIENT_OPTIONS_RE =
  /new\s+PealClient\s*\(\s*\{(?<body>[\s\S]*?)\}/gu;

const TS_SNAKE_OPTION_RE =
  /\b(?<opt>base_url|api_key|max_retries|timeout_in_seconds|abort_signal|posthog_session_id)\s*:/gu;

const TS_ABORT_SNAKE_RE = /\babort_signal\s*:/gu;

const PY_BLOCK_HEADER_RE =
  /^(?:(?:async\s+)?(?:def|for|with)|class|if|elif|else|try|except|finally|while|match|case)\b/u;

const PY_PEAL_SDK_RE = /\b(?:peal_social|Peal|AsyncPeal)\b/u;

const PY_DICT_KEY_RE =
  /(?<quote>["'])(?<key>[A-Za-z][A-Za-z0-9_]*)\k<quote>\s*:/gu;

const CAMEL_CASE_KEY_RE = /^[a-z]+[A-Z][A-Za-z0-9]*$/u;

const PY_CAMEL_SDK_METHOD_RE =
  /\.(?<method>proposeChange|approveChange|rejectChange|rollbackChange|configureWrites|connectAccount|disconnectAccount|withRawResponse|constructEvent|reserveUpload|markReady|submitForReview|configureSlots|createBatch|recordDecision|revokeBatch|issueApiKey|revokeApiKey|createConnectLink|revokeConnectLink)\b/gu;

const tsTranspiler = new Bun.Transpiler({ loader: "ts" });

const detectLanguage = (info: string): SnippetLanguage | null => {
  const firstToken =
    info
      .trim()
      .split(/[\s{]+/u)[0]
      ?.toLowerCase() ?? "";

  if (TS_LANG_TOKENS.has(firstToken)) {
    return "typescript";
  }

  if (PY_LANG_TOKENS.has(firstToken)) {
    return "python";
  }

  return null;
};

const isOptedOut = (info: string): boolean => OPT_OUT_TOKEN_RE.test(info);

const isClosingFenceLine = (
  trimmed: string,
  fenceChar: string,
  fenceLength: number
): boolean =>
  trimmed.length >= fenceLength && trimmed === fenceChar.repeat(trimmed.length);

const dedentLines = (lines: readonly string[], indent: string): string => {
  if (indent.length === 0) {
    return lines.join("\n");
  }

  return lines
    .map((line) => (line.startsWith(indent) ? line.slice(indent.length) : line))
    .join("\n");
};

export const extractFencedSnippets = (
  source: string,
  file: string
): readonly ExtractedSnippet[] => {
  const lines = source.replaceAll("\r\n", "\n").split("\n");
  const snippets: ExtractedSnippet[] = [];

  let activeFenceChar: string | null = null;
  let activeFenceLength = 0;
  let activeIndent = "";
  let activeInfo = "";
  let activeLang: SnippetLanguage | null = null;
  let activeStartLine = 0;
  let buffer: string[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";

    if (activeFenceChar === null) {
      const openMatch = FENCE_OPEN_RE.exec(line);

      if (openMatch === null) {
        continue;
      }

      const fence = openMatch.groups?.["fence"] ?? "";
      const fenceChar = fence[0] ?? "";
      const info = (openMatch.groups?.["info"] ?? "").trim();

      // CommonMark: backtick info strings cannot contain backticks.
      if (fenceChar === "`" && info.includes("`")) {
        continue;
      }

      activeFenceChar = fenceChar;
      activeFenceLength = fence.length;
      activeIndent = openMatch.groups?.["indent"] ?? "";
      activeInfo = info;
      activeLang = detectLanguage(info);
      activeStartLine = index + 2;
      buffer = [];
      continue;
    }

    const trimmed = line.trim();

    if (isClosingFenceLine(trimmed, activeFenceChar, activeFenceLength)) {
      if (activeLang !== null) {
        snippets.push({
          code: dedentLines(buffer, activeIndent),
          file,
          info: activeInfo,
          lang: activeLang,
          skipped: isOptedOut(activeInfo),
          startLine: activeStartLine,
        });
      }

      activeFenceChar = null;
      activeFenceLength = 0;
      activeIndent = "";
      activeInfo = "";
      activeLang = null;
      buffer = [];
      continue;
    }

    buffer.push(line);
  }

  return snippets;
};

const lineOffsetForIndex = (code: string, charIndex: number): number => {
  let offset = 0;

  for (let index = 0; index < charIndex && index < code.length; index += 1) {
    if (code[index] === "\n") {
      offset += 1;
    }
  }

  return offset;
};

const stripJsComments = (code: string): string =>
  code
    .replaceAll(/\/\*[\s\S]*?\*\//gu, (segment) =>
      segment.replaceAll(/[^\n]/gu, " ")
    )
    .replaceAll(/\/\/[^\n]*/gu, (segment) => " ".repeat(segment.length));

const checkDeclBeforeUse = (params: {
  readonly codeWithoutComments: string;
  readonly declPattern: RegExp;
  readonly formatMessage: (varName: string) => string;
  readonly rule: string;
  readonly snippet: ExtractedSnippet;
  readonly useSuffix: string;
}): readonly SnippetViolation[] => {
  const {
    codeWithoutComments,
    declPattern,
    formatMessage,
    rule,
    snippet,
    useSuffix,
  } = params;

  const violations: SnippetViolation[] = [];

  for (const match of codeWithoutComments.matchAll(declPattern)) {
    const varName = match.groups?.["name"];
    const declIndex = match.index;

    if (varName === undefined || declIndex === undefined) {
      continue;
    }

    const escaped = varName.replaceAll("$", "\\$");
    const useRe = new RegExp(`\\b${escaped}${useSuffix}`, "u");
    const useMatch = useRe.exec(codeWithoutComments);

    if (useMatch !== null && useMatch.index < declIndex) {
      violations.push({
        file: snippet.file,
        lang: "typescript",
        line:
          snippet.startLine + lineOffsetForIndex(snippet.code, useMatch.index),
        message: formatMessage(varName),
        rule,
      });
    }
  }

  return violations;
};

const checkTypeScriptSdkOptions = (
  snippet: ExtractedSnippet,
  codeWithoutComments: string
): readonly SnippetViolation[] => {
  const violations: SnippetViolation[] = [];

  for (const match of codeWithoutComments.matchAll(PEAL_CLIENT_OPTIONS_RE)) {
    const body = match.groups?.["body"] ?? "";
    const baseIndex = match.index ?? 0;

    for (const optMatch of body.matchAll(TS_SNAKE_OPTION_RE)) {
      const optionName = optMatch.groups?.["opt"] ?? "";

      violations.push({
        file: snippet.file,
        lang: "typescript",
        line:
          snippet.startLine +
          lineOffsetForIndex(snippet.code, baseIndex + (optMatch.index ?? 0)),
        message: `TypeScript SDK option \`${optionName}\` uses snake_case; use camelCase in \`PealClient\`.`,
        rule: "ts-peal-client-options",
      });
    }
  }

  for (const match of codeWithoutComments.matchAll(TS_ABORT_SNAKE_RE)) {
    violations.push({
      file: snippet.file,
      lang: "typescript",
      line:
        snippet.startLine + lineOffsetForIndex(snippet.code, match.index ?? 0),
      message:
        "TypeScript SDK request options use `abortSignal` (camelCase), not `abort_signal`.",
      rule: "ts-peal-client-options",
    });
  }

  return violations;
};

export const validateTypeScriptSnippet = (
  snippet: ExtractedSnippet
): readonly SnippetViolation[] => {
  try {
    tsTranspiler.transformSync(snippet.code);
  } catch (error: unknown) {
    return [
      {
        file: snippet.file,
        lang: "typescript",
        line: snippet.startLine,
        message: `TypeScript syntax error: ${error instanceof Error ? error.message : String(error)}`,
        rule: "ts-syntax",
      },
    ];
  }

  const codeWithoutComments = stripJsComments(snippet.code);

  return [
    ...checkDeclBeforeUse({
      codeWithoutComments,
      declPattern: ABORT_CONTROLLER_DECL_RE,
      formatMessage: (varName) =>
        `\`${varName}.signal\` is referenced before \`new AbortController()\` declares \`${varName}\`.`,
      rule: "ts-abort-controller-order",
      snippet,
      useSuffix: "\\.signal\\b",
    }),
    ...checkDeclBeforeUse({
      codeWithoutComments,
      declPattern: PEAL_CLIENT_DECL_RE,
      formatMessage: (varName) =>
        `\`${varName}\` is used before \`new PealClient(...)\` declares it.`,
      rule: "ts-peal-client-order",
      snippet,
      useSuffix: "\\.[a-zA-Z_]",
    }),
    ...checkTypeScriptSdkOptions(snippet, codeWithoutComments),
  ];
};

const stripPythonLineComment = (line: string): string => {
  let quote: string | null = null;
  let escaped = false;

  for (let index = 0; index < line.length; index += 1) {
    const ch = line[index] ?? "";

    if (escaped) {
      escaped = false;
      continue;
    }

    if (quote !== null) {
      if (ch === "\\") {
        escaped = true;
      } else if (ch === quote) {
        quote = null;
      }

      continue;
    }

    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === "#") {
      return line.slice(0, index);
    }
  }

  return line;
};

const leadingWhitespace = (line: string): string => {
  const match = /^[ \t]*/u.exec(line);

  return match?.[0] ?? "";
};

const checkPythonStructure = (
  snippet: ExtractedSnippet
): readonly SnippetViolation[] => {
  const violations: SnippetViolation[] = [];
  const lines = snippet.code.split("\n");

  for (let index = 0; index < lines.length; index += 1) {
    const rawLine = lines[index] ?? "";
    const indent = leadingWhitespace(rawLine);

    if (indent.includes("\t") && indent.includes(" ")) {
      violations.push({
        file: snippet.file,
        lang: "python",
        line: snippet.startLine + index,
        message: "Mixed tabs and spaces in Python indentation.",
        rule: "py-indentation",
      });
    }

    const codePart = stripPythonLineComment(rawLine).trim();

    if (
      codePart.length === 0 ||
      !codePart.endsWith(":") ||
      !PY_BLOCK_HEADER_RE.test(codePart)
    ) {
      continue;
    }

    // Single-line suites such as `if x: return` do not end with `:`.
    // Find the next non-blank, non-comment line and ensure its indent increases.
    let nextBodyIndex = -1;

    for (let lookahead = index + 1; lookahead < lines.length; lookahead += 1) {
      const candidate = stripPythonLineComment(lines[lookahead] ?? "").trim();

      if (candidate.length > 0) {
        nextBodyIndex = lookahead;
        break;
      }
    }

    if (nextBodyIndex === -1) {
      violations.push({
        file: snippet.file,
        lang: "python",
        line: snippet.startLine + index,
        message: `Python block header \`${codePart}\` has no indented body.`,
        rule: "py-indentation",
      });
      continue;
    }

    const bodyIndent = leadingWhitespace(lines[nextBodyIndex] ?? "");

    if (bodyIndent.length <= indent.length) {
      violations.push({
        file: snippet.file,
        lang: "python",
        line: snippet.startLine + nextBodyIndex,
        message: `Expected indented block after \`${codePart}\` (got ${String(bodyIndent.length)} leading whitespace chars vs header ${String(indent.length)}).`,
        rule: "py-indentation",
      });
    }
  }

  return violations;
};

const checkPythonSdkContract = (
  snippet: ExtractedSnippet
): readonly SnippetViolation[] => {
  if (!PY_PEAL_SDK_RE.test(snippet.code)) {
    return [];
  }

  const violations: SnippetViolation[] = [];
  const lines = snippet.code.split("\n");

  for (let index = 0; index < lines.length; index += 1) {
    const codePart = stripPythonLineComment(lines[index] ?? "");

    for (const keyMatch of codePart.matchAll(PY_DICT_KEY_RE)) {
      const key = keyMatch.groups?.["key"] ?? "";

      if (CAMEL_CASE_KEY_RE.test(key)) {
        violations.push({
          file: snippet.file,
          lang: "python",
          line: snippet.startLine + index,
          message: `Peal Python SDK request key \`"${key}"\` must use snake_case, not camelCase.`,
          rule: "py-sdk-snake-case",
        });
      }
    }

    for (const methodMatch of codePart.matchAll(PY_CAMEL_SDK_METHOD_RE)) {
      const method = methodMatch.groups?.["method"] ?? "";

      violations.push({
        file: snippet.file,
        lang: "python",
        line: snippet.startLine + index,
        message: `Peal Python SDK method \`.${method}\` must use snake_case, not TypeScript camelCase.`,
        rule: "py-sdk-snake-case",
      });
    }
  }

  return violations;
};

const runPyCompile = async (
  snippet: ExtractedSnippet,
  pythonBin: string
): Promise<readonly SnippetViolation[]> => {
  const tempDir = mkdtempSync(path.join(os.tmpdir(), "peal-py-snippet-"));
  const filePath = path.join(tempDir, "snippet.py");

  try {
    writeFileSync(filePath, `${snippet.code}\n`, "utf-8");

    const proc = Bun.spawn([pythonBin, "-m", "py_compile", filePath], {
      stderr: "pipe",
      stdout: "pipe",
    });

    const [stderr, exitCode] = await Promise.all([
      new Response(proc.stderr).text(),
      proc.exited,
    ]);

    if (exitCode === 0) {
      return [];
    }

    const lineMatch = /line\s+(?<line>\d+)/u.exec(stderr);

    const localLine =
      lineMatch?.groups?.["line"] === undefined
        ? 1
        : Math.trunc(Number(lineMatch.groups["line"]));

    const detail = stderr
      .trim()
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.length > 0)
      .slice(-2)
      .join(" | ");

    return [
      {
        file: snippet.file,
        lang: "python",
        line:
          snippet.startLine +
          (Number.isNaN(localLine) ? 0 : Math.max(0, localLine - 1)),
        message: `Python syntax error (py_compile): ${detail || "compilation failed"}`,
        rule: "py-syntax",
      },
    ];
  } finally {
    rmSync(tempDir, { force: true, recursive: true });
  }
};

export const validatePythonSnippet = async (
  snippet: ExtractedSnippet,
  pythonBin?: string | null
): Promise<readonly SnippetViolation[]> => {
  const resolvedPython =
    pythonBin === undefined ? Bun.which("python3") : pythonBin;

  const structureViolations = checkPythonStructure(snippet);
  const sdkViolations = checkPythonSdkContract(snippet);

  const syntaxViolations =
    resolvedPython === null ? [] : await runPyCompile(snippet, resolvedPython);

  // Deduplicate indentation errors when py_compile also flags IndentationError on the same snippet.
  const hasCompileError = syntaxViolations.length > 0;

  const filteredStructure = hasCompileError
    ? structureViolations.filter((item) => item.rule !== "py-indentation")
    : structureViolations;

  return [...syntaxViolations, ...filteredStructure, ...sdkViolations];
};

export const checkDocsSnippets = async (
  options: DocsSnippetsCheckOptions = {}
): Promise<DocsSnippetsCheckResult> => {
  const repoRoot = path.join(import.meta.dirname, "..");

  const contentDir =
    options.contentDir ??
    path.join(repoRoot, "packages", "site", "src", "content");

  const mdxFileGroups = await Promise.all(
    CONTENT_SUBDIRS.map(async (subdir): Promise<readonly string[]> => {
      const fullSubdir = path.join(contentDir, subdir);

      if (!existsSync(fullSubdir)) {
        return [];
      }

      const scanned = await Array.fromAsync(
        new Glob("**/*.mdx").scan({ cwd: fullSubdir, onlyFiles: true })
      );

      return scanned
        .toSorted()
        .map((rel) => path.join(subdir, rel).replaceAll("\\", "/"));
    })
  );

  const mdxFiles = mdxFileGroups.flat();

  const snippetGroups = await Promise.all(
    mdxFiles.map(async (relPath) => {
      const source = await Bun.file(path.join(contentDir, relPath)).text();

      return extractFencedSnippets(source, relPath);
    })
  );

  const allSnippets = snippetGroups.flat();

  const activeSnippets = allSnippets.filter((snippet) => !snippet.skipped);
  const skippedSnippets = allSnippets.length - activeSnippets.length;

  const violationGroups = await Promise.all(
    activeSnippets.map(async (snippet) =>
      snippet.lang === "typescript"
        ? validateTypeScriptSnippet(snippet)
        : await validatePythonSnippet(snippet, options.pythonBin)
    )
  );

  return {
    checkedFiles: mdxFiles.length,
    checkedSnippets: activeSnippets.length,
    skippedSnippets,
    violations: violationGroups.flat(),
  };
};

const parseCliArgs = (argv: readonly string[]): DocsSnippetsCheckOptions => {
  let contentDir: string | undefined;

  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === "--content-dir") {
      contentDir = argv[index + 1];
      index += 1;
    }
  }

  return contentDir === undefined ? {} : { contentDir };
};

if (import.meta.main) {
  const options = parseCliArgs(process.argv.slice(2));
  const result = await checkDocsSnippets(options);

  if (result.violations.length > 0) {
    for (const violation of result.violations) {
      process.stderr.write(
        `[docs-snippets] ${violation.rule} | ${violation.file}:${String(violation.line)} (${violation.lang}): ${violation.message}\n`
      );
    }

    process.stderr.write(
      `[docs-snippets] FAILED: ${String(result.violations.length)} violation(s) across ${String(result.checkedSnippets)} snippet(s) in ${String(result.checkedFiles)} file(s).\n`
    );
    process.exitCode = 1;
  } else {
    process.stdout.write(
      `[docs-snippets] OK: ${String(result.checkedSnippets)} snippet(s) verified (${String(result.skippedSnippets)} opted-out) across ${String(result.checkedFiles)} MDX file(s).\n`
    );
  }
}
