import type { Html } from "effect/ui/html";
import {
  Activity,
  Blocks,
  BookOpen,
  Bot,
  BotMessageSquare,
  Braces,
  CalendarDays,
  ChartLine,
  CheckCheck,
  Clock,
  Code,
  Film,
  GitPullRequest,
  Globe,
  Handshake,
  History,
  House,
  Image,
  Inbox,
  KeyRound,
  Layers,
  Megaphone,
  MessagesSquare,
  Newspaper,
  Package,
  PanelsTopLeft,
  PenLine,
  Plug,
  Rocket,
  Ruler,
  Scale,
  Server,
  ShieldCheck,
  Sparkles,
  SquareTerminal,
  Users,
  WandSparkles,
  Webhook,
} from "lucide";
import type { IconNode } from "lucide";

import { cx } from "./cx";
import { icon } from "./icon";

/**
 * Named Lucide icons serialized across static/SSR site and blog boundaries,
 * rendered directly from `lucide` IconNodes with zero `lucide-react`.
 */
export const siteIconNodes = {
  activity: Activity,
  blocks: Blocks,
  "book-open": BookOpen,
  bot: Bot,
  "bot-message": BotMessageSquare,
  braces: Braces,
  calendar: CalendarDays,
  chart: ChartLine,
  "check-check": CheckCheck,
  clock: Clock,
  code: Code,
  film: Film,
  globe: Globe,
  handshake: Handshake,
  history: History,
  home: House,
  image: Image,
  inbox: Inbox,
  key: KeyRound,
  layers: Layers,
  megaphone: Megaphone,
  messages: MessagesSquare,
  newspaper: Newspaper,
  package: Package,
  panels: PanelsTopLeft,
  pen: PenLine,
  plug: Plug,
  "pull-request": GitPullRequest,
  rocket: Rocket,
  ruler: Ruler,
  scale: Scale,
  server: Server,
  shield: ShieldCheck,
  sparkles: Sparkles,
  terminal: SquareTerminal,
  users: Users,
  wand: WandSparkles,
  webhook: Webhook,
} as const satisfies Record<string, IconNode>;

export type SiteIcon = keyof typeof siteIconNodes;

export type SiteMark =
  | {
      readonly colour?: string | undefined;
      readonly fillRule?: "evenodd" | undefined;
      readonly kind: "path";
      readonly path: string;
      readonly viewBox?: string | undefined;
    }
  | { readonly kind: "letters"; readonly letters: string };

export const uiSiteIcon = <Msg>(
  h: Html.H<Msg>,
  name: SiteIcon,
  className = "size-4 shrink-0"
) => icon(h, siteIconNodes[name], className);

export const uiSiteMark = <Msg>(
  h: Html.H<Msg>,
  mark: SiteMark,
  className?: string
) =>
  mark.kind === "path"
    ? h.svg
        .attrs({
          "aria-hidden": "true",
          fill: mark.colour ?? "currentColor",
          viewBox: mark.viewBox ?? "0 0 24 24",
        })
        .class(cx("size-4 shrink-0", className))
        .children(
          mark.fillRule === undefined
            ? h.path.attr("d", mark.path)
            : h.path.attrs({ d: mark.path, "fill-rule": mark.fillRule })
        )
    : h.span
        .attr("aria-hidden", "true")
        .class(
          cx(
            "bg-foreground text-background flex size-4 shrink-0 items-center justify-center rounded-sm text-[9px] leading-none font-semibold",
            className
          )
        )
        .children(mark.letters);
