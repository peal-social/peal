import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { locales } from "../src/i18n/locales.ts";
import { messages } from "../src/i18n/messages.ts";
import { legalDates, legalIndex } from "../src/legal-page.ts";
import { legalDocuments } from "../src/legal.ts";
import type { LegalDocument } from "../src/legal.ts";

const summary = (name: LegalDocument) => ({
  description: `About ${name}.`,
  title: name,
});

const documentHref = (name: LegalDocument) => `/${name}/`;

describe("the legal page", () => {
  const { featured, groups } = legalIndex(
    messages("en").legalPage,
    documentHref,
    summary
  );

  it("lists every document once", () => {
    expect(
      [...featured, ...groups.flatMap(({ links }) => links)]
        .map(({ href }) => href)
        .toSorted()
    ).toStrictEqual(
      legalDocuments.map((name) => documentHref(name)).toSorted()
    );
  });

  it("opens on the privacy policy, the terms and the data processing agreement", () => {
    expect(featured.map(({ href }) => href)).toStrictEqual([
      "/privacy/",
      "/terms/",
      "/dpa/",
    ]);
  });
});

describe("the legal documents", () => {
  it.each(locales)("each have a version in %s", (locale) => {
    const files = readdirSync(
      path.join(import.meta.dirname, "../src/content/legal", locale)
    );

    expect(files.toSorted()).toStrictEqual(
      legalDocuments.map((name) => `${name}.md`).toSorted()
    );
  });

  it("show when they took effect and when they last changed", () => {
    const dates = {
      effective: new Date("2026-11-13"),
      updated: new Date("2026-11-25"),
    };

    expect(legalDates(messages("en").legalPage, "en", dates)).toStrictEqual([
      "Effective date: 13 November 2026",
      "Last updated: 25 November 2026",
    ]);
    expect(legalDates(messages("fr").legalPage, "fr", dates)).toStrictEqual([
      "Date d’entrée en vigueur : 13 novembre 2026",
      "Dernière mise à jour : 25 novembre 2026",
    ]);
    expect(legalDates(messages("en").legalPage, "en", {})).toStrictEqual([]);
  });

  it("names the consumer mediator in EN and FR terms and legal notice with no draft placeholders", () => {
    for (const locale of locales) {
      for (const doc of ["terms.md", "legal-notice.md"]) {
        const content = readFileSync(
          path.join(import.meta.dirname, "../src/content/legal", locale, doc),
          "utf-8"
        );

        expect(content).toContain("Médiation Solution");
        expect(content).toContain("MS/26/F10D6096");
      }

      for (const name of legalDocuments) {
        const content = readFileSync(
          path.join(
            import.meta.dirname,
            "../src/content/legal",
            locale,
            `${name}.md`
          ),
          "utf-8"
        );

        expect(content).not.toMatch(/\[(?:TODO|TBD|INSERT|PLACEHOLDER)\b/iu);
        expect(content).not.toContain("Peal SAS");
      }

      const notice = readFileSync(
        path.join(
          import.meta.dirname,
          "../src/content/legal",
          locale,
          "legal-notice.md"
        ),
        "utf-8"
      );

      expect(notice).toContain("FR24 133 102 822");
      expect(notice).toContain("+33 7 66 90 46 73");
    }
  });

  it("serves a valid .well-known/security.txt with Contact, Expires, and Canonical fields", () => {
    const securityTxt = readFileSync(
      path.join(import.meta.dirname, "../public/.well-known/security.txt"),
      "utf-8"
    );

    expect(securityTxt).toMatch(/^Contact:\s*mailto:security@peal\.social$/mu);
    expect(securityTxt).toMatch(/^Expires:\s*\d{4}-\d{2}-\d{2}T/mu);
    expect(securityTxt).toMatch(
      /^Canonical:\s*https:\/\/peal\.social\/\.well-known\/security\.txt$/mu
    );
  });
});
