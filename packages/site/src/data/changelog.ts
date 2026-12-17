export interface ChangelogEntry {
  readonly date: string;
  readonly slug: string;
  readonly summary: string;
  readonly title: string;
  readonly version: string;
}

export const changelogEntries: readonly ChangelogEntry[] = [
  {
    date: "2026-12-15",
    slug: "peal-v2-clean-slate-launch",
    summary:
      "Peal V2 ships with native publishing across 8 social networks (including Instagram Stories photo/video, Peal Cloud X $0.20 link-post blocking with BYO X App support, and TikTok 5-min visibility checks), Meta & Google Ads v26 Change Sheets with 1-click rollback, zero-login mobile agency review links, Remote MCP derived from @alchemy.run/domain/Ai, Fern Apache-2.0 TypeScript & Python SDKs, and 2-container Docker self-hosting.",
    title:
      "Peal V2: 8 Social Networks, Safety-First Ads Control Plane & Remote MCP",
    version: "v2.0.0",
  },
];
