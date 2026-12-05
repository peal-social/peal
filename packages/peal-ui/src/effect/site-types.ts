import { Schema } from "effect";
import type { Cta } from "../lib/site/measurement/events";
import type { SiteStatus } from "../lib/site/status";
import type { SiteIcon, SiteMark } from "./site-icons";

// ---------------------------------------------------------------------------
// Shared Effect Schemas for Astro SSR <-> Hydration props
// ---------------------------------------------------------------------------

export const SiteIconSchema = Schema.Literals([
  "activity",
  "blocks",
  "book-open",
  "bot",
  "bot-message",
  "braces",
  "calendar",
  "chart",
  "check-check",
  "clock",
  "code",
  "film",
  "globe",
  "handshake",
  "history",
  "home",
  "image",
  "inbox",
  "key",
  "layers",
  "megaphone",
  "messages",
  "newspaper",
  "package",
  "panels",
  "pen",
  "plug",
  "pull-request",
  "rocket",
  "ruler",
  "scale",
  "server",
  "shield",
  "sparkles",
  "terminal",
  "users",
  "wand",
  "webhook",
]);

export const SiteMarkSchema = Schema.Union([
  Schema.Struct({
    colour: Schema.optional(Schema.String),
    fillRule: Schema.optional(Schema.Literal("evenodd")),
    kind: Schema.Literal("path"),
    path: Schema.String,
    viewBox: Schema.optional(Schema.String),
  }),
  Schema.Struct({
    kind: Schema.Literal("letters"),
    letters: Schema.String,
  }),
]);

export const markKey = (mark: SiteMark): string =>
  mark.kind === "path" ? mark.path : mark.letters;

export const MockStateSchema = Schema.Literals(["done", "pending", "warning"]);

export type MockState = typeof MockStateSchema.Type;

export const MockChipSchema = Schema.Struct({
  state: Schema.optional(MockStateSchema),
  text: Schema.String,
});

export type MockChipContent = typeof MockChipSchema.Type;

export interface MockRow {
  readonly chip?: MockChipContent | undefined;
  readonly label: string;
  readonly value: string;
}

export interface RepoPull {
  readonly href: string;
  readonly number: number;
  readonly title: string;
}

export type FeatureIllustration =
  | {
      readonly kind: "window";
      readonly rows: readonly MockRow[];
      readonly url: string;
    }
  | {
      readonly chips: readonly MockChipContent[];
      readonly kind: "chips";
    }
  | { readonly icon: SiteIcon; readonly kind: "pixel" }
  | {
      readonly href: string;
      readonly kind: "repository";
      readonly mark: SiteMark;
      readonly name: string;
      readonly pulls: readonly RepoPull[];
      readonly pullsLabel: string;
      readonly stars?: string | undefined;
      readonly starsLabel: string;
    };

export interface FeatureCellContent {
  readonly icon: SiteIcon;
  readonly illustration?: FeatureIllustration | undefined;
  readonly label: string;
  readonly lead: string;
  readonly link?: { readonly href: string; readonly label: string } | undefined;
  readonly text: string;
  readonly wide?: boolean | undefined;
}

export interface SectionTitle {
  readonly muted?: string | undefined;
  readonly text: string;
}

// ---------------------------------------------------------------------------
// AppMock & ProductPair
// ---------------------------------------------------------------------------

export interface AppMockNavItem {
  readonly current?: boolean | undefined;
  readonly icon: SiteIcon;
  readonly label: string;
}

export interface AppMockNavGroup {
  readonly items: readonly AppMockNavItem[];
  readonly label?: string | undefined;
}

export interface AppMockPost {
  readonly chip: MockChipContent;
  readonly mark: SiteMark;
  readonly time: string;
}

export interface AppMockCard {
  readonly caption?: string | undefined;
  readonly rows: readonly MockRow[];
  readonly title: string;
}

export type AppMockContent =
  | {
      readonly days: readonly {
        readonly label: string;
        readonly posts: readonly AppMockPost[];
      }[];
      readonly kind: "calendar";
    }
  | { readonly cards: readonly AppMockCard[]; readonly kind: "cards" };

export type AppMode = "console" | "studio";

export interface AppMockProps {
  readonly account: string;
  readonly actions?: readonly string[] | undefined;
  readonly className?: string | undefined;
  readonly content: AppMockContent;
  readonly groups: readonly AppMockNavGroup[];
  readonly mode: AppMode;
  readonly modes: Readonly<Record<AppMode, string>>;
  readonly page: string;
  readonly section?: string | undefined;
  readonly settings: string;
  readonly workspace: string;
}

export interface ProductSummary {
  readonly line: string;
  readonly name: string;
}

// ---------------------------------------------------------------------------
// ProductBento & ProductRows
// ---------------------------------------------------------------------------

export interface BentoPreview {
  readonly count: string;
  readonly fit: MockChipContent;
  readonly mark: SiteMark;
  readonly name: string;
  readonly text: string;
}

export interface BentoReview {
  readonly approve: string;
  readonly comment: {
    readonly badge: string;
    readonly initials: string;
    readonly name: string;
    readonly text: string;
  };
  readonly requestChanges: string;
  readonly status: MockChipContent;
  readonly text: string;
  readonly url: string;
}

export type BentoIllustration =
  | { readonly kind: "previews"; readonly previews: readonly BentoPreview[] }
  | { readonly kind: "review"; readonly review: BentoReview };

export interface BentoCard {
  readonly icon: SiteIcon;
  readonly illustration: BentoIllustration;
  readonly label: string;
  readonly lead: string;
  readonly link?: { readonly href: string; readonly label: string } | undefined;
  readonly text: string;
}

export interface BentoTile {
  readonly href?: string | undefined;
  readonly icon: SiteIcon;
  readonly label: string;
  readonly text: string;
}

export interface ConnectRow {
  readonly action: string;
  readonly connected: boolean;
  readonly mark: SiteMark;
  readonly name: string;
}

export interface ConnectPage {
  readonly asks: string;
  readonly heading: string;
  readonly partner: { readonly initials: string; readonly name: string };
  readonly rows: readonly ConnectRow[];
  readonly url: string;
}

export type RowCodeSlot = `code${string}`;

export type RowDemo =
  | { readonly kind: "code"; readonly slot: RowCodeSlot }
  | { readonly connect: ConnectPage; readonly kind: "connect" }
  | {
      readonly kind: "tiles";
      readonly tiles: readonly {
        readonly href: string;
        readonly mark: SiteMark;
        readonly title: string;
      }[];
    };

export interface ProductRow {
  readonly demo: RowDemo;
  readonly icon: SiteIcon;
  readonly link?: { readonly href: string; readonly label: string } | undefined;
  readonly text: string;
  readonly title: string;
}

// ---------------------------------------------------------------------------
// CTA & CodeBlock
// ---------------------------------------------------------------------------

export interface CtaLink {
  readonly href: string;
  readonly label: string;
  readonly measure?: Cta | undefined;
}

export const CodeChoiceSchema = Schema.Struct({
  filename: Schema.optional(Schema.String),
  icon: Schema.optional(SiteIconSchema),
  label: Schema.String,
  mark: Schema.optional(SiteMarkSchema),
  value: Schema.String,
});

export type CodeChoice = typeof CodeChoiceSchema.Type;

export const CodeSampleSchema = Schema.Struct({
  filename: Schema.optional(Schema.String),
  highlighted: Schema.String,
  icon: Schema.optional(SiteIconSchema),
  label: Schema.String,
  mark: Schema.optional(SiteMarkSchema),
  value: Schema.String,
});

export type CodeSample = typeof CodeSampleSchema.Type;

export const CodeBlockContentSchema = Schema.Struct({
  className: Schema.optional(Schema.String),
  copied: Schema.String,
  copy: Schema.String,
  label: Schema.String,
  lineNumbers: Schema.optional(Schema.Boolean),
  response: Schema.optional(CodeSampleSchema),
  samples: Schema.Array(CodeSampleSchema),
});

export type CodeBlockContent = typeof CodeBlockContentSchema.Type;

// ---------------------------------------------------------------------------
// ComposerMock & HeroStage
// ---------------------------------------------------------------------------

export const ComposerMockChannelSchema = Schema.Struct({
  count: Schema.String,
  fit: MockChipSchema,
  handle: Schema.String,
  mark: SiteMarkSchema,
  name: Schema.String,
  text: Schema.String,
  value: Schema.String,
});

export type ComposerMockChannel = typeof ComposerMockChannelSchema.Type;

export const ComposerMockPropsSchema = Schema.Struct({
  action: Schema.String,
  author: Schema.Struct({
    initials: Schema.String,
    name: Schema.String,
  }),
  channels: Schema.Array(ComposerMockChannelSchema),
  channelsLabel: Schema.String,
  className: Schema.optional(Schema.String),
  previewLabel: Schema.String,
  textLabel: Schema.String,
  time: Schema.String,
  url: Schema.String,
});

export type ComposerMockProps = typeof ComposerMockPropsSchema.Type;

export const StageChipSchema = Schema.Struct({
  href: Schema.String,
  icon: SiteIconSchema,
  label: Schema.String,
});

export type StageChip = typeof StageChipSchema.Type;

export const StageContentSchema = Schema.Union([
  Schema.Struct({
    composer: ComposerMockPropsSchema,
    kind: Schema.Literal("composer"),
  }),
  Schema.Struct({
    kind: Schema.Literal("code"),
  }),
]);

export type StageContent = typeof StageContentSchema.Type;

export const StageTabSchema = Schema.Struct({
  chips: Schema.Array(StageChipSchema),
  chipsLabel: Schema.String,
  content: StageContentSchema,
  label: Schema.String,
  tile: Schema.Literals(["ink", "light"]),
  value: Schema.String,
});

export type StageTab = typeof StageTabSchema.Type;

// ---------------------------------------------------------------------------
// ConnectMenu
// ---------------------------------------------------------------------------

export const ConnectClientSchema = Schema.Union([
  Schema.Struct({
    href: Schema.String,
    icon: Schema.optional(Schema.Undefined),
    mark: SiteMarkSchema,
    measure: Schema.optional(Schema.String),
    name: Schema.String,
  }),
  Schema.Struct({
    href: Schema.String,
    icon: Schema.String,
    mark: Schema.optional(Schema.Undefined),
    measure: Schema.optional(Schema.String),
    name: Schema.String,
  }),
]);

export type ConnectClient = {
  readonly href: string;
  readonly measure?: Cta | undefined;
  readonly name: string;
} & (
  | { readonly icon?: undefined; readonly mark: SiteMark }
  | { readonly icon: string; readonly mark?: undefined }
);

export const ConnectSetupSchema = Schema.Struct({
  copied: Schema.String,
  label: Schema.String,
  prompt: Schema.String,
});

export type ConnectSetup = typeof ConnectSetupSchema.Type;

export interface ConnectMenuProps {
  readonly className?: string | undefined;
  readonly clients: readonly ConnectClient[];
  readonly label: string;
  readonly place: "hero";
  readonly setup?: ConnectSetup | undefined;
}

// ---------------------------------------------------------------------------
// SiteHeader & SiteFooter
// ---------------------------------------------------------------------------

export const SiteLinkSchema = Schema.Struct({
  href: Schema.String,
  label: Schema.String,
  measure: Schema.optional(Schema.String),
});

export interface SiteLink {
  readonly href: string;
  readonly label: string;
  readonly measure?: Cta | undefined;
}

export const SiteMenuLinkSchema = Schema.Struct({
  href: Schema.String,
  icon: Schema.optional(SiteIconSchema),
  intro: Schema.optional(
    Schema.Struct({
      body: Schema.String,
      headline: Schema.String,
    }),
  ),
  mark: Schema.optional(SiteMarkSchema),
  title: Schema.String,
});

export type SiteMenuLink = typeof SiteMenuLinkSchema.Type;

export const SiteMenuGroupSchema = Schema.Struct({
  columns: Schema.optional(Schema.Literals([1, 2])),
  description: Schema.optional(Schema.String),
  label: Schema.String,
  links: Schema.Array(SiteMenuLinkSchema),
  stack: Schema.optional(Schema.Boolean),
});

export type SiteMenuGroup = typeof SiteMenuGroupSchema.Type;

export const SiteMenuFeatureSchema = Schema.Struct({
  caption: Schema.String,
  description: Schema.String,
  href: Schema.String,
  illustration: Schema.optional(Schema.Literal("fan-out")),
  marks: Schema.Array(SiteMarkSchema).pipe(Schema.optional),
  title: Schema.String,
});

export type SiteMenuFeature = typeof SiteMenuFeatureSchema.Type;

export const SiteMenuSchema = Schema.Struct({
  feature: Schema.optional(SiteMenuFeatureSchema),
  footer: Schema.optional(SiteLinkSchema),
  groups: Schema.Array(SiteMenuGroupSchema),
  kind: Schema.Literal("menu"),
  label: Schema.String,
  preview: Schema.optional(Schema.Literals(["menu", "rows"])),
  value: Schema.String,
});

export interface SiteMenu {
  readonly feature?: SiteMenuFeature | undefined;
  readonly footer?: SiteLink | undefined;
  readonly groups: readonly SiteMenuGroup[];
  readonly kind: "menu";
  readonly label: string;
  readonly preview?: "menu" | "rows" | undefined;
  readonly value: string;
}

export const SiteNavLinkSchema = Schema.Struct({
  current: Schema.optional(Schema.Boolean),
  href: Schema.String,
  kind: Schema.Literal("link"),
  label: Schema.String,
  measure: Schema.optional(Schema.String),
});

export interface SiteNavLink extends SiteLink {
  readonly current?: boolean | undefined;
  readonly kind: "link";
}

export const SiteNavItemSchema = Schema.Union([SiteMenuSchema, SiteNavLinkSchema]);

export type SiteNavItem = SiteMenu | SiteNavLink;

export const SiteHeaderPropsSchema = Schema.Struct({
  className: Schema.optional(Schema.String),
  discord: Schema.optional(
    Schema.Struct({
      href: Schema.String,
      label: Schema.String,
      mark: SiteMarkSchema,
      measure: Schema.optional(Schema.String),
    }),
  ),
  drawer: Schema.Struct({
    close: Schema.String,
    open: Schema.String,
    title: Schema.String,
  }),
  getStarted: Schema.optional(SiteLinkSchema),
  github: Schema.optional(
    Schema.Struct({
      href: Schema.String,
      label: Schema.String,
      mark: SiteMarkSchema,
      measure: Schema.optional(Schema.String),
      stars: Schema.optional(Schema.String),
      starsLabel: Schema.String,
    }),
  ),
  home: Schema.Struct({
    href: Schema.String,
    label: Schema.String,
    name: Schema.String,
  }),
  items: Schema.Array(SiteNavItemSchema),
  label: Schema.String,
  signIn: Schema.optional(SiteLinkSchema),
});

export interface SiteHeaderProps {
  readonly className?: string | undefined;
  readonly discord?: (SiteLink & { readonly mark: SiteMark }) | undefined;
  readonly drawer: {
    readonly close: string;
    readonly open: string;
    readonly title: string;
  };
  readonly getStarted?: SiteLink | undefined;
  readonly github?:
    | (SiteLink & {
        readonly mark: SiteMark;
        readonly stars?: string | undefined;
        readonly starsLabel: string;
      })
    | undefined;
  readonly home: {
    readonly href: string;
    readonly label: string;
    readonly name: string;
  };
  readonly items: readonly SiteNavItem[];
  readonly label: string;
  readonly signIn?: SiteLink | undefined;
}

export const LanguageMenuLinkSchema = Schema.Struct({
  current: Schema.optional(Schema.Boolean),
  href: Schema.String,
  hrefLang: Schema.String,
  label: Schema.String,
  lang: Schema.String,
});

export type LanguageMenuLink = typeof LanguageMenuLinkSchema.Type;

export const SiteFooterLinkSchema = Schema.Struct({
  current: Schema.optional(Schema.Boolean),
  href: Schema.String,
  label: Schema.String,
  opens: Schema.optional(Schema.Literal("consent")),
  rel: Schema.optional(Schema.String),
});

export type SiteFooterLink = typeof SiteFooterLinkSchema.Type;

export const SiteFooterColumnSchema = Schema.Struct({
  label: Schema.String,
  links: Schema.Array(SiteFooterLinkSchema),
});

export type SiteFooterColumn = typeof SiteFooterColumnSchema.Type;

export const FooterStatusSchema = Schema.Struct({
  api: Schema.String,
  href: Schema.String,
  label: Schema.String,
  states: Schema.Struct({
    degraded: Schema.String,
    down: Schema.String,
    up: Schema.String,
  }),
});

export interface FooterStatus {
  readonly api: string;
  readonly href: string;
  readonly label: string;
  readonly states: Readonly<Record<SiteStatus, string>>;
}

export const SiteFooterPropsSchema = Schema.Struct({
  captions: Schema.optional(
    Schema.Struct({
      end: Schema.optional(Schema.String),
      start: Schema.optional(Schema.String),
    }),
  ),
  className: Schema.optional(Schema.String),
  columns: Schema.Array(SiteFooterColumnSchema),
  home: Schema.Struct({
    href: Schema.String,
    label: Schema.String,
    name: Schema.String,
  }),
  languages: Schema.optional(
    Schema.Struct({
      label: Schema.String,
      links: Schema.Array(LanguageMenuLinkSchema),
    }),
  ),
  status: Schema.optional(FooterStatusSchema),
});

export interface SiteFooterProps {
  readonly captions?:
    | { readonly end?: string | undefined; readonly start?: string | undefined }
    | undefined;
  readonly className?: string | undefined;
  readonly columns: readonly SiteFooterColumn[];
  readonly home: {
    readonly href: string;
    readonly label: string;
    readonly name: string;
  };
  readonly languages?:
    | {
        readonly label: string;
        readonly links: readonly LanguageMenuLink[];
      }
    | undefined;
  readonly status?: FooterStatus | undefined;
}

// ---------------------------------------------------------------------------
// FAQ, Pricing & RateCard
// ---------------------------------------------------------------------------

export const FaqQuestionSchema = Schema.Struct({
  answer: Schema.String,
  question: Schema.String,
});

export type FaqQuestion = typeof FaqQuestionSchema.Type;

export const FaqGroupSchema = Schema.Struct({
  questions: Schema.Array(FaqQuestionSchema),
  title: Schema.String,
});

export type FaqGroup = typeof FaqGroupSchema.Type;

export const RateCardPlanSchema = Schema.Struct({
  action: Schema.optional(
    Schema.Struct({
      href: Schema.String,
      label: Schema.String,
      primary: Schema.optional(Schema.Boolean),
    }),
  ),
  line: Schema.String,
  name: Schema.String,
});

export type RateCardPlan = typeof RateCardPlanSchema.Type;

export const RateCardRowSchema = Schema.Struct({
  check: Schema.optional(Schema.Boolean),
  marks: Schema.Array(SiteMarkSchema).pipe(Schema.optional),
  name: Schema.String,
  note: Schema.optional(Schema.String),
  tag: Schema.optional(Schema.String),
  values: Schema.Array(Schema.String),
});

export type RateCardRow = typeof RateCardRowSchema.Type;

export const RateCardGroupSchema = Schema.Struct({
  icon: SiteIconSchema,
  id: Schema.String,
  lead: Schema.optional(Schema.String),
  rows: Schema.Array(RateCardRowSchema),
  title: Schema.String,
});

export type RateCardGroup = typeof RateCardGroupSchema.Type;

export const AccountPricerSidePlanSchema = Schema.Struct({
  action: Schema.optional(
    Schema.Struct({
      href: Schema.String,
      label: Schema.String,
      measure: Schema.optional(Schema.String),
    }),
  ),
  items: Schema.Array(Schema.String),
  line: Schema.String,
  price: Schema.String,
  title: Schema.String,
});

export type AccountPricerSidePlan = typeof AccountPricerSidePlanSchema.Type;

export const AccountPricerTextSchema = Schema.Struct({
  average: Schema.String,
  cloud: Schema.Struct({
    line: Schema.String,
    title: Schema.String,
  }),
  decrease: Schema.String,
  excluded: Schema.String,
  free: Schema.String,
  increase: Schema.String,
  label: Schema.String,
  last: Schema.String,
  perAccount: Schema.String,
  perMonth: Schema.String,
  range: Schema.String,
  valueText: Schema.String,
});

export type AccountPricerText = typeof AccountPricerTextSchema.Type;

export const PriceBandSchema = Schema.Struct({
  monthly: Schema.Number,
  upTo: Schema.NullOr(Schema.Number),
});

export type { SiteIcon, SiteMark } from "./site-icons";
