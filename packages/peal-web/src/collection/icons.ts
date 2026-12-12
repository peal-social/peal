import * as Schema from "effect/Schema";
import {
  Calendar,
  Circle,
  Columns3,
  Inbox,
  LayoutList,
  ListFilter,
  Radio,
  Sparkles,
  Tag,
  User,
  type IconNode,
} from "lucide";

export const CollectionIconSchema = Schema.Literals([
  "status",
  "channel",
  "tag",
  "author",
  "date",
  "filter",
  "list",
  "board",
  "calendar",
  "inbox",
  "sparkles",
  "circle",
]);

export type CollectionIcon = typeof CollectionIconSchema.Type;

const iconMap: Readonly<Record<CollectionIcon, IconNode>> = {
  status: Circle,
  channel: Radio,
  tag: Tag,
  author: User,
  date: Calendar,
  filter: ListFilter,
  list: LayoutList,
  board: Columns3,
  calendar: Calendar,
  inbox: Inbox,
  sparkles: Sparkles,
  circle: Circle,
};

export const resolveCollectionIcon = (name: CollectionIcon): IconNode => iconMap[name];
