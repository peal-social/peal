// Runs the installed oxlint over small programs, so an upgrade can't silently disable a rule.
import { afterAll, expect, it } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import effectUi from "../src/effect-ui.ts";
import effect from "../src/effect.ts";

interface Examples {
  readonly accepts: readonly string[];
  readonly reports: readonly string[];
}

const examples = {
  "effect-ui/carry-requirements-through-view-helpers": {
    reports: [
      `type Body = View.Content<Message, any>`,
      `type Body = View.Children<Message, any>`,
      `const page = (body: View.Children<Message>) => body`,
    ],
    accepts: [
      `const page = <M, R = never>(body: View.Content<M, R>) => body`,
      `type Body = View.Content<Message>`,
      `interface Options<M, C extends View.Children<M> = []> { children: C }`,
      `const parse = (value: any) => value`,
    ],
  },
  "effect-ui/name-derived-model-values-next": {
    reports: [
      `const Added = ($) => { const newSlides = add($.model.slides); return $.evolve({ slides: newSlides }) }`,
      `const Added = ($) => { const updatedSlides = add($.model.slides); return $.evolve({ slides: () => updatedSlides }) }`,
    ],
    accepts: [
      `const Added = ($) => { const nextSlides = add($.model.slides); return $.evolve({ slides: nextSlides }) }`,
      // A thing just made replaces nothing.
      `const Added = ($) => { const newSlide = make(); return $.evolve({ slides: [newSlide] }) }`,
      `const add = (slides) => { const newSlides = copy(slides); return { slides: newSlides } }`,
    ],
  },
  "effect-ui/name-test-harnesses-by-kind": {
    reports: [`function* test() { const app = yield* Scene.make(App) }`],
    accepts: [`function* test() { const scene = yield* Scene.make(App) }`],
  },
  "effect-ui/render-optional-children-with-and": {
    reports: [`h.div.children(open ? panel : null)`],
    accepts: [`h.div.children(open && panel, open ? panel : button)`],
  },
  "effect-ui/reserve-pascal-case-for-components": {
    reports: [
      `export const NavLinks = (h, model) => h.nav`,
      `function NavLinks(h) { return h.nav }`,
    ],
    accepts: [
      `const navLinks = (h) => h.nav`,
      `const SearchBox = SearchBoxDef.make({ view: (h) => h.input })`,
      `const Total = (hours) => hours`,
    ],
  },
  "effect-ui/separate-update-handlers": {
    reports: [
      `Def.make({ update: {\n  Opened: ($) => $.model,\n  Closed: ($) => $.model\n} })`,
    ],
    accepts: [
      `Def.make({ update: {\n  Opened: ($) => $.model,\n\n  Closed: ($) => $.model\n} })`,
    ],
  },
  "effect-ui/use-null-for-a-model-without-state": {
    reports: [`Component.define({ model: Schema.Struct({}) })`],
    accepts: [`Component.define({ model: Schema.Null })`],
  },
  "effect/dispatch-unions-exhaustively": {
    reports: [`switch (state) { default: }`],
    accepts: [`State.match(state, { Idle: () => 0 })`],
  },
  "effect/give-each-step-one-job": {
    reports: [
      `posts.flatMap((post) => post.draft ? [post.id] : [])`,
      `Array.flatMap(posts, (post) => { return post.draft ? [] : [post.id] })`,
    ],
    accepts: [
      `posts.flatMap((post) => post.parts)`,
      `posts.flatMap((post) => post.draft ? [post.id, post.title] : [])`,
      `posts.flatMap((post) => post.draft ? [...post.parts] : [])`,
      // Filtering first would renumber the items.
      `posts.flatMap((post, index) => post.draft ? [index] : [])`,
      `pipe(posts, Array.filter(isDraft), Array.map((post) => post.id))`,
    ],
  },
  "effect/keep-effect-import-names": {
    reports: [
      `import { Array as Arr } from "effect"`,
      `import * as Arr from "effect/Array"`,
    ],
    accepts: [`import { Array } from "effect"; Array.map(posts, toId)`],
  },
  "effect/name-option-bindings-maybe": {
    reports: [
      `import { Option } from "effect"; const post = Option.fromNullishOr(row)`,
      `import * as Option from "effect/Option"; const post = row.pipe(Option.fromNullishOr, Option.map(toPost))`,
      `import { Array } from "effect"; const post = Array.findFirst(posts, isDraft)`,
      `import { Schema } from "effect"; const decoded = Schema.decodeUnknownOption(Post)(body)`,
      `import { Effect } from "effect"; function* load() { const store = yield* Effect.serviceOption(Store) }`,
    ],
    accepts: [
      `import { Option } from "effect"; const maybePost = Option.fromNullishOr(row)`,
      // These answer functions, a value, or belong to something other than Effect.
      `import { Option } from "effect"; const toTitle = Option.map((post) => post.title)`,
      `import { Schema } from "effect"; const decodePost = Schema.decodeUnknownOption(Post)`,
      `import { Option } from "effect"; const post = row.pipe(Option.map(toPost), Option.getOrNull)`,
      `const first = Array.findFirst(posts, isDraft)`,
      `const cached = cache.get(key)`,
    ],
  },
  "effect/name-parameters-with-an-object": {
    reports: [
      `const rename = (store: Store, workspaceId: string, name: string) => store`,
      `const rename = Effect.fn("rename")(function* (store: Store, id: string, name: string | null) {})`,
      `function cap(amount: number, limit: number, currency: string) {}`,
      `interface Store { readonly fail: (workspaceId: string, jobId: string, at: number) => void }`,
      `interface Store { fail(workspaceId: string, jobId: string, at: number): void }`,
    ],
    accepts: [
      `const rename = (store: Store, input: { readonly id: string; readonly name: string }) => store`,
      // Two parameters are left to review.
      `const isAfter = (day: string, other: string) => day > other`,
      `const slice = (text: string, start: number, end: number) => text`,
      `const at = (text: string, index: number, fallback: string) => text`,
      `posts.reduce((total: number, count: number, index: number) => total + count)`,
      // `h.lazy` compares the view's arguments one by one.
      `const row = <M>(h: H, id: string, name: string) => h; h.lazy(row<M>, id, name)`,
      `const row = (h: H, id: string, name: string) => h; h.lazy(row, id, name)`,
    ],
  },
  "effect/prefer-effect-array-helpers": {
    reports: [
      `const isEmpty = (posts: ReadonlyArray<Post>) => posts.length === 0`,
      `const isEmpty = (posts: readonly Post[] | null) => posts !== null && 0 < posts.length`,
      `const drafts = posts.filter(isDraft); if (drafts.length > 0) {}`,
      `posts.map(toId).length >= 1`,
      `interface Props { readonly posts: ReadonlyArray<Post> }; const view = (props: Props) => props.posts.length !== 0`,
      `const view = ({ posts }: { readonly posts: Post[] }) => posts.length < 1`,
      `import { Array } from "effect"; const ids = Array.map(posts, toId); ids.length === 0`,
    ],
    accepts: [
      // Text and bytes have a length too, and an unknown value may be either.
      `const isEmpty = (text: string) => text.length === 0`,
      `const isEmpty = (bytes: Uint8Array) => bytes.length === 0`,
      `const isEmpty = (value: string | readonly string[]) => value.length === 0`,
      `title.trim().length > 0`,
      `posts.length === 0`,
      `import { Option } from "effect"; Option.map(maybePosts, toIds).length === 0`,
      `const isThread = (posts: Post[]) => posts.length > 1`,
      `const isEmpty = (posts?: Post[]) => posts?.length === 0`,
    ],
  },
  "effect/separate-top-level-definitions": {
    reports: [
      `const toId = (post) => post.id\nconst toTitle = (post) => post.title`,
      `interface Post {\n  id: string\n} // a post\n/** An account. */\nexport interface Account {\n  id: string\n}`,
    ],
    accepts: [
      `export const Role = Schema.Literals(["Owner"])\nexport type Role = typeof Role.Type`,
      `const Post = Schema.Struct({\n  id: Id\n})\ntype PostType = typeof Post.Type`,
      `const minimum = 1\nconst maximum = 2\nconst pattern =\n  /a/u`,
      `class Closed extends Domain.Rejection("Closed") {}\nclass Expired extends Domain.Rejection(\n  "Expired"\n) {}`,
      `function parse(value: string): string\nfunction parse(value: number): number\nfunction parse(value) { return value }`,
      `import { a } from "a"\nconst toId = (post) => post.id\n\nconst toTitle = (post) => post.title\nrun()`,
    ],
  },
  "effect/separate-yields-from-the-return": {
    reports: [
      `function* load() {\n  const post = yield* find()\n  return post.id\n}`,
    ],
    accepts: [
      `function* load() {\n  const post = yield* find()\n\n  return post.id\n}`,
    ],
  },
  "effect/spell-out-application-names": {
    reports: [
      `posts.map((p) => p.id)`,
      `const h = host`,
      `try { load() } catch (e) { log(e) }`,
      `const load = (res: Response) => res`,
      `const load = (ws: Workspace) => ws`,
    ],
    accepts: [
      `posts.map((post) => post.id)`,
      `const view = (h, model) => h.p`,
      `const update = ($, _) => $.model`,
      `const draw = (x: number, y: number) => x + y`,
      `const load = ({ ctx }) => ctx.id`,
      `const { cfg: config, p: post } = payload`,
      `const load = (id, url, params) => fetch(url)`,
      `const identity = <A>(value: A) => value`,
    ],
  },
  "effect/use-named-combinators": {
    reports: [
      `Option.match(maybePost, { onNone: () => [], onSome: (post) => [post.id] })`,
      `Option.match(maybePost, { onNone: () => null, onSome: (post) => post })`,
    ],
    accepts: [
      `Option.match(maybePost, { onNone: () => 0, onSome: (post) => post.count })`,
    ],
  },
} satisfies Record<string, Examples>;

const fixes = [
  {
    flag: "--fix",
    from: `Def.make({ update: {\n  Opened: ($) => $.model,\n  Closed: ($) => $.model\n} })`,
    rule: "effect-ui/separate-update-handlers",
    to: `Def.make({ update: {\n  Opened: ($) => $.model,\n\n  Closed: ($) => $.model\n} })`,
  },
  {
    flag: "--fix",
    from: `interface Post {\n  id: string\n} // a post\n/** An account. */\nexport interface Account {\n  id: string\n}`,
    rule: "effect/separate-top-level-definitions",
    to: `interface Post {\n  id: string\n} // a post\n\n/** An account. */\nexport interface Account {\n  id: string\n}`,
  },
  {
    flag: "--fix",
    from: `function* load() {\n  const post = yield* find()\n  return post.id\n}`,
    rule: "effect/separate-yields-from-the-return",
    to: `function* load() {\n  const post = yield* find()\n\n  return post.id\n}`,
  },
  {
    flag: "--fix-suggestions",
    from: `const load = (ws: Workspace) => ({ id: ws.id, ws })`,
    rule: "effect/spell-out-application-names",
    to: `const load = (workspace: Workspace) => ({ id: workspace.id, ws: workspace })`,
  },
  {
    // The word is taken, so there is no rename to apply.
    flag: "--fix-suggestions",
    from: `const load = (error: Error) => run((err) => [err, error])`,
    rule: "effect/spell-out-application-names",
    to: `const load = (error: Error) => run((err) => [err, error])`,
  },
] as const;

const packageDir = path.resolve(import.meta.dir, "..");
const oxlint = path.resolve(packageDir, "../../node_modules/.bin/oxlint");
const workDir = mkdtempSync(path.join(tmpdir(), "peal-oxlint-"));

afterAll(() => {
  rmSync(workDir, { force: true, recursive: true });
});

interface Case {
  readonly programs: readonly string[];
  readonly rule: string;
}

/**
 * Lints every case in one run, each with its own rule only, and answers the diagnostics of each
 * program and what is left of its source. Starting oxlint once per case is slow on a busy machine.
 */
const lintAll = (cases: readonly Case[], flags: readonly string[] = []) => {
  const dir = mkdtempSync(path.join(workDir, "run-"));

  const programs = cases.map((entry, caseIndex) => ({
    files: entry.programs.map((source, index) => ({
      name: `programs/${caseIndex}/${index}.ts`,
      source,
    })),
    folder: `programs/${caseIndex}`,
    rule: entry.rule,
  }));

  for (const { files, folder } of programs) {
    mkdirSync(path.join(dir, folder), { recursive: true });

    for (const { name, source } of files) {
      writeFileSync(path.join(dir, name), source);
    }
  }

  writeFileSync(
    path.join(dir, "config.json"),
    JSON.stringify({
      categories: { correctness: "off" },
      jsPlugins: ["effect", "effect-ui"].map((name) =>
        path.join(packageDir, "src", `${name}.ts`)
      ),
      overrides: programs.map(({ folder, rule }) => ({
        files: [`${folder}/**`],
        rules: { [rule]: "error" },
      })),
      plugins: [],
    })
  );

  const { stderr, stdout } = Bun.spawnSync(
    [oxlint, "-c", "config.json", "--format", "unix", ...flags, "programs"],
    { cwd: dir }
  );

  expect(stderr.toString()).toBe("");

  const lines = stdout.toString().split("\n");

  return programs.map(({ files }) =>
    files.map(({ name }) => ({
      diagnostics: lines.filter((line) => line.includes(`${name}:`)),
      source: readFileSync(path.join(dir, name), "utf-8"),
    }))
  );
};

it("registers every rule, with programs it reports and programs it accepts", () => {
  const files = ["effect", "effect-ui"].flatMap((plugin) =>
    readdirSync(path.join(packageDir, "src", plugin)).map(
      (file) => `${plugin}/${path.basename(file, ".ts")}`
    )
  );

  const registered = [effect, effectUi].flatMap(({ meta, rules }) =>
    Object.keys(rules).map((rule) => `${meta?.name}/${rule}`)
  );

  const covered = Object.entries(examples).flatMap(
    ([rule, { accepts, reports }]) =>
      accepts.length > 0 && reports.length > 0 ? rule : []
  );

  expect(registered.toSorted()).toEqual(files.toSorted());
  expect(covered.toSorted()).toEqual(registered.toSorted());
});

const rules = Object.entries(examples);

const linted = lintAll(
  rules.map(([rule, { accepts, reports }]) => ({
    programs: [...reports, ...accepts],
    rule,
  }))
);

for (const [index, [rule, { accepts, reports }]] of rules.entries()) {
  it(`${rule} reports what it should and nothing else`, () => {
    const code = `${rule.replace("/", "(")})`;

    const outcome = linted[index]?.map(({ diagnostics, source }) => ({
      reported: diagnostics.map((line) => line.includes(code)),
      source,
    }));

    expect(outcome).toEqual([
      ...reports.map((source) => ({ reported: [true], source })),
      ...accepts.map((source) => ({ reported: [], source })),
    ]);
  });
}

const fixed = new Map(
  [...new Set(fixes.map(({ flag }) => flag))].map((flag) => {
    const cases = fixes.filter((fix) => fix.flag === flag);

    const results = lintAll(
      cases.map(({ from, rule }) => ({ programs: [from], rule })),
      [flag]
    );

    return [
      flag,
      new Map(cases.map((fix, index) => [fix, results[index]?.[0]?.source])),
    ];
  })
);

for (const fix of fixes) {
  it(`${fix.rule} turns ${JSON.stringify(fix.from)} into ${JSON.stringify(fix.to)}`, () => {
    expect(fixed.get(fix.flag)?.get(fix)).toBe(fix.to);
  });
}
