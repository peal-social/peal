import { buildPealCodeTheme } from "peal-ui/lib/highlighted-code";
import type { ThemeRegistration } from "shiki";

/** Dual-theme Shiki registration driven by `--code-*` CSS variables. Nothing bold or italic. */
export const pealTheme: ThemeRegistration = buildPealCodeTheme("peal", "light");
