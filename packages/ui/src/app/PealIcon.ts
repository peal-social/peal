import type { Html } from "effect/ui/html";
import {
  AppWindow,
  ArrowLeft,
  ArrowUpDown,
  BarChart3,
  Bell,
  Building2,
  Calendar,
  Camera,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronsUpDown,
  CircleAlert,
  CircleCheck,
  Clock,
  Copy,
  CreditCard,
  Ellipsis,
  FileText,
  Globe,
  Image,
  Info,
  KeyRound,
  LayoutGrid,
  LayoutList,
  Link2,
  ListFilter,
  LogOut,
  PanelLeft,
  Plus,
  Rows3,
  ScrollText,
  Search,
  Settings,
  Shield,
  SlidersHorizontal,
  Sparkles,
  SunMoon,
  Terminal,
  TrendingUp,
  TriangleAlert,
  Upload,
  User,
  UserPlus,
  Users,
  Webhook,
  X,
} from "lucide";

/** Lucide SVG primitive tuple node (`[tag, attrs][]`). */
export type PealIconNode = readonly (readonly [
  string,
  Readonly<Record<string, string | number | undefined>>,
])[];

/** Curated Lucide 24×24 icon nodes shared across `@peal/ui` and `@peal/app`. */
export const pealIcons = {
  appWindow: AppWindow,
  arrowLeft: ArrowLeft,
  arrowUpDown: ArrowUpDown,
  barChart3: BarChart3,
  bell: Bell,
  building2: Building2,
  calendar: Calendar,
  camera: Camera,
  check: Check,
  chevronDown: ChevronDown,
  chevronLeft: ChevronLeft,
  chevronRight: ChevronRight,
  chevronsUpDown: ChevronsUpDown,
  circleAlert: CircleAlert,
  circleCheck: CircleCheck,
  clock: Clock,
  copy: Copy,
  creditCard: CreditCard,
  ellipsis: Ellipsis,
  fileText: FileText,
  globe: Globe,
  image: Image,
  info: Info,
  keyRound: KeyRound,
  layoutGrid: LayoutGrid,
  layoutList: LayoutList,
  link2: Link2,
  listFilter: ListFilter,
  logOut: LogOut,
  panelLeft: PanelLeft,
  plus: Plus,
  rows3: Rows3,
  scrollText: ScrollText,
  search: Search,
  settings: Settings,
  shield: Shield,
  slidersHorizontal: SlidersHorizontal,
  sparkles: Sparkles,
  sunMoon: SunMoon,
  terminal: Terminal,
  trendingUp: TrendingUp,
  triangleAlert: TriangleAlert,
  upload: Upload,
  user: User,
  userPlus: UserPlus,
  users: Users,
  webhook: Webhook,
  x: X,
} as const satisfies Record<string, PealIconNode>;

const attrString = (
  attrs: Readonly<Record<string, string | number | undefined>>,
  key: string,
): string | undefined => {
  const value = attrs[key];

  return value === undefined ? undefined : String(value);
};

const renderIconChild = <M>(
  h: Html.H<M>,
  tag: string,
  attrs: Readonly<Record<string, string | number | undefined>>,
  index: number,
) => {
  const key = `${tag}-${String(index)}`;

  if (tag === "path") {
    return h.path.key(key).attrs({
      d: attrString(attrs, "d"),
      pathLength: attrString(attrs, "pathLength"),
    });
  }

  if (tag === "circle") {
    return h.circle.key(key).attrs({
      cx: attrString(attrs, "cx"),
      cy: attrString(attrs, "cy"),
      pathLength: attrString(attrs, "pathLength"),
      r: attrString(attrs, "r"),
    });
  }

  if (tag === "rect") {
    return h.rect.key(key).attrs({
      height: attrString(attrs, "height"),
      pathLength: attrString(attrs, "pathLength"),
      rx: attrString(attrs, "rx"),
      ry: attrString(attrs, "ry"),
      width: attrString(attrs, "width"),
      x: attrString(attrs, "x"),
      y: attrString(attrs, "y"),
    });
  }

  if (tag === "line") {
    return h.line.key(key).attrs({
      pathLength: attrString(attrs, "pathLength"),
      x1: attrString(attrs, "x1"),
      x2: attrString(attrs, "x2"),
      y1: attrString(attrs, "y1"),
      y2: attrString(attrs, "y2"),
    });
  }

  if (tag === "polyline") {
    return h.polyline.key(key).attrs({
      pathLength: attrString(attrs, "pathLength"),
      points: attrString(attrs, "points"),
    });
  }

  if (tag === "polygon") {
    return h.polygon.key(key).attrs({
      pathLength: attrString(attrs, "pathLength"),
      points: attrString(attrs, "points"),
    });
  }

  if (tag === "ellipse") {
    return h.ellipse.key(key).attrs({
      cx: attrString(attrs, "cx"),
      cy: attrString(attrs, "cy"),
      pathLength: attrString(attrs, "pathLength"),
      rx: attrString(attrs, "rx"),
      ry: attrString(attrs, "ry"),
    });
  }

  return null;
};

/** Renders a crisp 24×24 Lucide icon in pure Effect UI with consistent stroke geometry. */
export const PealIcon = <M>(
  h: Html.H<M>,
  icon: PealIconNode,
  className = "h-4 w-4 shrink-0",
  strokeWidth = 1.75,
) =>
  h.svg
    .class(className)
    .attrs({
      "aria-hidden": "true",
      fill: "none",
      stroke: "currentColor",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "stroke-width": String(strokeWidth),
      viewBox: "0 0 24 24",
    })
    .children(icon.map(([tag, attrs], index) => renderIconChild(h, tag, attrs, index)));
