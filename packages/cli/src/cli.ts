import { createPealClient } from "@peal-social/sdk";
import type { PealClient } from "@peal-social/sdk";
import { SocialPlatform, allSocialPlatforms } from "@peal/shared/Platforms";
import { measureText, platformRules, xLinksIn } from "@peal/shared/PostText";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

export class CliUsageError extends Schema.TaggedError<
  CliUsageError,
  { readonly brand: unique symbol }
>()("CliUsageError", {
  message: Schema.String,
}) {}

export class CliExecutionError extends Schema.TaggedError<
  CliExecutionError,
  { readonly brand: unique symbol }
>()("CliExecutionError", {
  message: Schema.String,
}) {}

export interface CliRuntimeOptions {
  readonly apiKey?: string;
  readonly baseUrl: string;
  readonly client?: PealClient;
}

const parseFlags = (args: readonly string[]): ReadonlyMap<string, string> => {
  const flags = new Map<string, string>();
  for (let i = 0; i < args.length; i += 1) {
    const token = args[i];
    if (token !== undefined && token.startsWith("--")) {
      const key = token.slice(2);
      const next = args[i + 1];
      if (next !== undefined && !next.startsWith("--")) {
        flags.set(key, next);
        i += 1;
      } else {
        flags.set(key, "true");
      }
    }
  }

  return flags;
};

const requireFlag = (
  flags: ReadonlyMap<string, string>,
  name: string,
): Effect.Effect<string, CliUsageError> => {
  const value = flags.get(name);
  if (value === undefined || value.trim().length === 0) {
    return new CliUsageError({ message: `Missing required flag --${name}` });
  }

  return Effect.succeed(value.trim());
};

const JsonCodec = Schema.fromJsonString(Schema.Unknown);

const formatJson = <A>(value: A): Effect.Effect<string> =>
  Schema.encodeEffect(JsonCodec)(value).pipe(Effect.orElseSucceed(() => "{}"));

/**
 * Node- and Bun-compatible Effect CLI command runner built on `@peal-social/sdk` and `@peal/shared`.
 */
export const runPealCli = (
  argv: readonly string[],
  options: CliRuntimeOptions,
): Effect.Effect<string, CliUsageError | CliExecutionError> =>
  Effect.gen(function* () {
    const [group, subcommand, ...rest] = argv;
    const flags = parseFlags(rest);
    const client =
      options.client ??
      createPealClient({
        ...(options.apiKey !== undefined ? { apiKey: options.apiKey } : {}),
        baseUrl: options.baseUrl,
      });

    if (group === undefined || group === "help" || group === "--help") {
      return [
        "peal — Open-source social media & Meta/Google Ads control plane CLI",
        "",
        "Commands:",
        "  peal platforms                                          List all 8 social networks & limits",
        "  peal posts validate --platform <p> --text <copy>        Validate text length & X $0.20 link guardrail",
        "  peal posts create --workspace <ws> --text <t> --targets <ids>  Create a draft post",
        "  peal posts list --workspace <ws>                        List posts in workspace",
        "  peal posts schedule --workspace <ws> --post <id> --at <iso>    Schedule an approved post",
        "  peal channels list --workspace <ws>                     List connected social channels",
        "  peal reviews create --workspace <ws> --title <t> --posts <ids> Create zero-login /review/:token link",
        "  peal ads accounts --workspace <ws>                      List connected Meta/Google Ads accounts",
        "  peal ads propose --workspace <ws> --account <a> --network <meta|google> --kind <k> --target <ref> --field <f> --current <c> --proposed <p> --budget-cents <n> --rationale <r>",
      ].join("\n");
    }

    if (group === "platforms") {
      const specs = allSocialPlatforms.map((platform) => {
        const rules = platformRules[platform];
        const primaryLimit = rules.textLimits[0];

        return {
          maxCharacters: primaryLimit?.maximum ?? 3000,
          platform,
          supportsFirstComment: rules.followUps?.kind === "comment",
          supportsStories: platform === "instagram" || platform === "facebook",
          supportsThreads: rules.followUps?.kind === "thread",
        };
      });
      const out = yield* formatJson({ adsNetworks: ["meta", "google"], platforms: specs });

      return out;
    }

    if (group === "posts" && subcommand === "validate") {
      const rawPlatform = yield* requireFlag(flags, "platform");
      const text = yield* requireFlag(flags, "text");
      const decoded = Schema.decodeUnknownOption(SocialPlatform)(rawPlatform);
      if (Option.isNone(decoded)) {
        return yield* new CliUsageError({ message: `Unsupported platform "${rawPlatform}"` });
      }

      const rules = platformRules[decoded.value];
      const primaryLimit = rules.textLimits[0];
      const maxCharacters = primaryLimit?.maximum ?? 3000;
      const characterCount = measureText(text, primaryLimit?.unit ?? "graphemes");
      const links = xLinksIn(text);
      const warnings: string[] = [];
      if (characterCount > maxCharacters) {
        warnings.push(
          `Text length (${String(characterCount)}) exceeds ${decoded.value} limit (${String(maxCharacters)}).`,
        );
      }

      if (decoded.value === "x" && links.length > 0) {
        warnings.push("X link post carries $0.20 X API surcharge.");
      }

      const out = yield* formatJson({
        characterCount,
        linkCount: links.length,
        maxCharacters,
        platform: decoded.value,
        valid: characterCount > 0 && characterCount <= maxCharacters,
        warnings,
      });

      return out;
    }

    if (group === "posts" && subcommand === "create") {
      const workspaceId = yield* requireFlag(flags, "workspace");
      const text = yield* requireFlag(flags, "text");
      const targetsRaw = yield* requireFlag(flags, "targets");
      const targetAccountIds = targetsRaw
        .split(",")
        .map((item) => item.trim())
        .filter((item) => item.length > 0);
      const created = yield* Effect.tryPromise({
        catch: (err) => new CliExecutionError({ message: String(err) }),
        try: () => client.posts.create(workspaceId, { targetAccountIds, text }),
      });
      const out = yield* formatJson(created);

      return out;
    }

    if (group === "posts" && subcommand === "list") {
      const workspaceId = yield* requireFlag(flags, "workspace");
      const listed = yield* Effect.tryPromise({
        catch: (err) => new CliExecutionError({ message: String(err) }),
        try: () => client.posts.list(workspaceId),
      });
      const out = yield* formatJson(listed);

      return out;
    }

    if (group === "posts" && subcommand === "schedule") {
      const workspaceId = yield* requireFlag(flags, "workspace");
      const postId = yield* requireFlag(flags, "post");
      const scheduledForIso = yield* requireFlag(flags, "at");
      const scheduled = yield* Effect.tryPromise({
        catch: (err) => new CliExecutionError({ message: String(err) }),
        try: () => client.posts.schedule(workspaceId, postId, { scheduledForIso }),
      });
      const out = yield* formatJson(scheduled);

      return out;
    }

    if (group === "channels" && subcommand === "list") {
      const workspaceId = yield* requireFlag(flags, "workspace");
      const channels = yield* Effect.tryPromise({
        catch: (err) => new CliExecutionError({ message: String(err) }),
        try: () => client.workspaces.listChannels(workspaceId),
      });
      const out = yield* formatJson(channels);

      return out;
    }

    if (group === "reviews" && subcommand === "create") {
      const workspaceId = yield* requireFlag(flags, "workspace");
      const title = yield* requireFlag(flags, "title");
      const postsRaw = yield* requireFlag(flags, "posts");
      const postIds = postsRaw
        .split(",")
        .map((item) => item.trim())
        .filter((item) => item.length > 0);
      const created = yield* Effect.tryPromise({
        catch: (err) => new CliExecutionError({ message: String(err) }),
        try: () => client.reviews.createBatch(workspaceId, { postIds, title }),
      });
      const out = yield* formatJson(created);

      return out;
    }

    if (group === "ads" && subcommand === "accounts") {
      const workspaceId = yield* requireFlag(flags, "workspace");
      const accounts = yield* Effect.tryPromise({
        catch: (err) => new CliExecutionError({ message: String(err) }),
        try: () => client.ads.listAccounts(workspaceId),
      });
      const out = yield* formatJson(accounts);

      return out;
    }

    if (group === "ads" && subcommand === "propose") {
      const workspaceId = yield* requireFlag(flags, "workspace");
      const adAccountId = yield* requireFlag(flags, "account");
      const networkRaw = yield* requireFlag(flags, "network");
      const targetRef = yield* requireFlag(flags, "target");
      const field = yield* requireFlag(flags, "field");
      const currentValue = yield* requireFlag(flags, "current");
      const proposedValue = yield* requireFlag(flags, "proposed");
      const budgetCentsRaw = yield* requireFlag(flags, "budget-cents");
      const rationale = yield* requireFlag(flags, "rationale");
      const network = networkRaw === "google" ? ("google" as const) : ("meta" as const);
      const proposedDailyBudgetCents = Number.parseInt(budgetCentsRaw, 10) || 0;

      const proposal = yield* Effect.tryPromise({
        catch: (err) => new CliExecutionError({ message: String(err) }),
        try: () =>
          client.ads.proposeChange(workspaceId, {
            adAccountId,
            currentValue,
            estimatedDailySpendDeltaCents: proposedDailyBudgetCents,
            field,
            kind: "updateBudget",
            network,
            proposedDailyBudgetCents,
            proposedValue,
            rationale,
            targetRef,
          }),
      });
      const out = yield* formatJson(proposal);

      return out;
    }

    return yield* new CliUsageError({
      message: `Unknown command "${argv.join(" ")}". Run \`peal --help\` for usage.`,
    });
  });
