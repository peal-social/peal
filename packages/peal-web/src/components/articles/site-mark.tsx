import type { SitePlatform } from "peal-domain-social-accounts/Platform";
import { siDevdotto, siHashnode, siWordpress } from "simple-icons";

import { BrandMark } from "#components/shell/brand-mark.tsx";
import type { Brand } from "#components/shell/brand-mark.tsx";

// simple-icons' marks of the websites articles go to; both kinds of
// WordPress site show WordPress's (DESIGN.md, "Icons").
const marks: Readonly<Record<SitePlatform, Brand>> = {
  devto: siDevdotto,
  hashnode: siHashnode,
  wordpress: siWordpress,
  wordpressCom: siWordpress,
};

/**
 * A website's platform mark on a white tile with a hairline, as the
 * channels' marks are drawn before a name.
 */
export const SiteMark = ({ platform }: { readonly platform: SitePlatform }) => (
  <span className="bg-card ring-border inline-flex size-5 shrink-0 items-center justify-center rounded-sm ring-1 [&_svg]:size-3.5">
    <BrandMark icon={marks[platform]} />
  </span>
);
