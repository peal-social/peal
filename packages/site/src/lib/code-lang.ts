import type { CodeLanguage } from "astro";

const LANGUAGES: ReadonlyMap<
  string,
  readonly [language: CodeLanguage, label: string]
> = new Map<string, readonly [CodeLanguage, string]>([
  ["ansi", ["ansi", "Output"]],
  ["bash", ["bash", "Terminal"]],
  ["cli", ["bash", "Terminal"]],
  ["css", ["css", "CSS"]],
  ["curl", ["bash", "cURL"]],
  ["diff", ["diff", "Diff"]],
  ["docker", ["dockerfile", "Dockerfile"]],
  ["dockerfile", ["dockerfile", "Dockerfile"]],
  ["dotenv", ["dotenv", ".env"]],
  ["env", ["dotenv", ".env"]],
  ["go", ["go", "Go"]],
  ["graphql", ["graphql", "GraphQL"]],
  ["html", ["html", "HTML"]],
  ["http", ["http", "HTTP"]],
  ["ini", ["ini", "INI"]],
  ["javascript", ["javascript", "JavaScript"]],
  ["js", ["javascript", "JavaScript"]],
  ["json", ["json", "JSON"]],
  ["jsonc", ["jsonc", "JSON"]],
  ["jsx", ["jsx", "JSX"]],
  ["markdown", ["markdown", "Markdown"]],
  ["md", ["markdown", "Markdown"]],
  ["mdx", ["mdx", "MDX"]],
  ["plaintext", ["plaintext", "Text"]],
  ["py", ["python", "Python"]],
  ["python", ["python", "Python"]],
  ["rust", ["rust", "Rust"]],
  ["sh", ["bash", "Terminal"]],
  ["shell", ["bash", "Terminal"]],
  ["shellscript", ["bash", "Terminal"]],
  ["sql", ["sql", "SQL"]],
  ["text", ["plaintext", "Text"]],
  ["toml", ["toml", "TOML"]],
  ["ts", ["typescript", "TypeScript"]],
  ["tsx", ["tsx", "TSX"]],
  ["txt", ["plaintext", "Text"]],
  ["typescript", ["typescript", "TypeScript"]],
  ["xml", ["xml", "XML"]],
  ["yaml", ["yaml", "YAML"]],
  ["yml", ["yaml", "YAML"]],
  ["zsh", ["bash", "Terminal"]],
]);

const languageOf = (
  lang: string | undefined
): readonly [language: CodeLanguage, label: string] =>
  LANGUAGES.get((lang ?? "").trim().toLowerCase()) ?? ["plaintext", "Text"];

/** The highlighter's name for a language written on a code block. */
export const resolveCodeLanguage = (lang: string | undefined): CodeLanguage =>
  languageOf(lang)[0];

/** What the bar above a code block says when it has no file name. */
export const codeLanguageLabel = (lang: string | undefined): string =>
  languageOf(lang)[1];
