import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { resolveSvgAssetSrc } from "../src/icons/_render.ts";
import {
  CLIENT_ICON_SPECS,
  PEAL_MARK_FACETS,
  PEAL_PIXEL_GRID,
  PEAL_PIXEL_ROWS,
  PEAL_PIXEL_SIZE,
  PLATFORM_ICON_SPECS,
} from "../src/icons/index.ts";

const iconsRoot = path.join(import.meta.dirname, "../src/icons");
const readIcon = (relPath: string) => readFileSync(path.join(iconsRoot, relPath), "utf-8");

const listSvgs = (subdir: string) =>
  readdirSync(path.join(iconsRoot, subdir))
    .filter((entry) => entry.endsWith(".svg"))
    .toSorted();

describe("peal-ui/icons single source of truth", () => {
  it("stores valid standalone SVG files for every peal, platform, and client mark", () => {
    for (const dir of ["peal", "platforms", "clients"]) {
      const files = listSvgs(dir);
      expect(files.length).toBeGreaterThan(0);
      for (const file of files) {
        const raw = readIcon(path.join(dir, file)).trim();
        expect(raw.includes("<svg")).toBe(true);
        expect(raw.endsWith("</svg>")).toBe(true);
      }
    }
  });

  it("keeps one dedicated TypeScript icon module per SVG mark", () => {
    for (const dir of ["platforms", "clients"]) {
      const svgs = listSvgs(dir);
      const tsFiles = readdirSync(path.join(iconsRoot, dir))
        .filter((entry) => entry.endsWith(".ts"))
        .toSorted();
      expect(tsFiles.length).toBeGreaterThan(0);
      for (const file of svgs) {
        if (file === "hermes-light.svg" || file === "hermes-dark.svg") {
          expect(tsFiles).toContain("hermes.ts");
        } else {
          expect(tsFiles).toContain(file.replace(/\.svg$/u, ".ts"));
        }
      }
    }
  });

  it("derives peal/pixel-mark.svg directly from the exact 6 triangles of peal/mark.svg using square rects", () => {
    const markSvg = readIcon("peal/mark.svg");
    for (const facet of PEAL_MARK_FACETS) {
      expect(markSvg).toContain(`d="${facet.d}"`);
      expect(markSvg).toContain(`fill="${facet.fill}"`);
    }

    const pixelSvg = readIcon("peal/pixel-mark.svg");
    expect(pixelSvg).toContain(`viewBox="0 0 ${PEAL_PIXEL_GRID} ${PEAL_PIXEL_GRID}"`);
    expect(pixelSvg).not.toContain("<circle");

    const expectedRects = PEAL_PIXEL_ROWS.flatMap((row) =>
      row.cells.map((cell) => {
        const op = cell.opacity < 1 ? ` fill-opacity="${cell.opacity}"` : "";
        return `<rect x="${cell.x}" y="${cell.y}" width="${PEAL_PIXEL_SIZE}" height="${PEAL_PIXEL_SIZE}" fill="${cell.fill}"${op} />`;
      }),
    );

    expect(expectedRects.length).toBeGreaterThan(120);
    for (const rect of expectedRects) {
      expect(pixelSvg).toContain(rect);
    }
  });

  it("keeps every inline platform icon path in sync with its .svg file", () => {
    const fileMap = {
      bluesky: "platforms/bluesky.svg",
      devto: "platforms/devto.svg",
      discord: "platforms/discord.svg",
      facebook: "platforms/facebook.svg",
      hashnode: "platforms/hashnode.svg",
      instagram: "platforms/instagram.svg",
      linkedin: "platforms/linkedin.svg",
      mastodon: "platforms/mastodon.svg",
      pinterest: "platforms/pinterest.svg",
      snapchat: "platforms/snapchat.svg",
      telegram: "platforms/telegram.svg",
      threads: "platforms/threads.svg",
      tiktok: "platforms/tiktok.svg",
      whatsapp: "platforms/whatsapp.svg",
      wordpress: "platforms/wordpress.svg",
      wordpressCom: "platforms/wordpress.svg",
      x: "platforms/x.svg",
      youtube: "platforms/youtube.svg",
    } satisfies Record<string, string>;
    const fileEntries = new Map<string, string>(Object.entries(fileMap));

    for (const [id, spec] of Object.entries(PLATFORM_ICON_SPECS)) {
      if (spec.kind === "path") {
        const file = fileEntries.get(id);
        expect(file).toBeDefined();
        expect(readIcon(file!)).toContain(`d="${spec.path}"`);
      } else {
        expect(spec.kind).toBe("asset");
        expect(resolveSvgAssetSrc(spec.src).length).toBeGreaterThan(0);
      }
    }
  });

  it("keeps every inline client icon path in sync with its .svg file and wires dual-theme Hermes SVGs", () => {
    const fileMap = {
      "claude-code": "clients/claude.svg",
      claude: "clients/claude.svg",
      cursor: "clients/cursor.svg",
      codex: "clients/codex.svg",
      chatgpt: "clients/chatgpt.svg",
      "gemini-cli": "clients/gemini.svg",
      "grok-bot": "clients/grok-bot.svg",
      "http-api": "clients/http-api.svg",
      microsoft: "clients/microsoft.svg",
      muse: "clients/muse.svg",
      n8n: "clients/n8n.svg",
      reddit: "clients/reddit.svg",
      sdk: "clients/typescript.svg",
    } satisfies Record<string, string>;
    const fileEntries = new Map<string, string>(Object.entries(fileMap));

    for (const [id, spec] of Object.entries(CLIENT_ICON_SPECS)) {
      if (spec.kind === "path") {
        const file = fileEntries.get(id);
        expect(file).toBeDefined();
        expect(readIcon(file!)).toContain(`d="${spec.path}"`);
      } else if (spec.kind === "dual-asset") {
        expect(id).toBe("hermes");
        expect(resolveSvgAssetSrc(spec.lightSrc).length).toBeGreaterThan(0);
        expect(resolveSvgAssetSrc(spec.darkSrc).length).toBeGreaterThan(0);
      } else {
        expect(resolveSvgAssetSrc(spec.src).length).toBeGreaterThan(0);
      }
    }
  });
});
