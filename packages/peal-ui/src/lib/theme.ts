/**
 * Shared dual-theme (`system | light | dark`) state and zero-FOUC pre-paint
 * script for `peal-web`, `peal-site`, `peal-blog`, and `peal-docs`.
 *
 * Theme switches strictly through `.dark` + `data-theme="light" | "dark"` on
 * `document.documentElement`, driving semantic CSS variables in `tokens.css`.
 */

import { darkNeutrals, neutrals } from "./design-tokens";

export type ThemePreference = "dark" | "light" | "system";

export type ResolvedTheme = "dark" | "light";

export const THEME_STORAGE_KEY = "peal-theme";
export const THEME_CHANGE_EVENT = "peal-theme-change";

export const THEME_COLORS: Readonly<Record<ResolvedTheme, string>> = {
  dark: darkNeutrals.background,
  light: neutrals.background,
};

export const parseThemePreference = (value: string | null | undefined): ThemePreference => {
  if (value === "light" || value === "dark" || value === "system") {
    return value;
  }

  return "system";
};

export const resolveTheme = (
  preference: ThemePreference,
  systemPrefersDark: boolean,
): ResolvedTheme => {
  if (preference === "light" || preference === "dark") {
    return preference;
  }

  return systemPrefersDark ? "dark" : "light";
};

const readSystemPrefersDark = (): boolean =>
  globalThis.matchMedia?.("(prefers-color-scheme: dark)").matches ?? false;

export const getThemePreference = (): ThemePreference => {
  try {
    return parseThemePreference(globalThis.localStorage?.getItem(THEME_STORAGE_KEY));
  } catch {
    return "system";
  }
};

export const getResolvedTheme = (): ResolvedTheme => {
  if (typeof document !== "undefined") {
    const attr = document.documentElement.dataset["theme"];

    if (attr === "light" || attr === "dark") {
      return attr;
    }

    if (document.documentElement.classList.contains("dark")) {
      return "dark";
    }
  }

  return resolveTheme(getThemePreference(), readSystemPrefersDark());
};

export const applyTheme = (preference: ThemePreference): ResolvedTheme => {
  const resolved = resolveTheme(preference, readSystemPrefersDark());

  if (typeof document !== "undefined") {
    const root = document.documentElement;

    root.classList.toggle("dark", resolved === "dark");
    root.dataset["theme"] = resolved;
    root.dataset["themePreference"] = preference;
    root.style.colorScheme = resolved;

    const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');

    if (meta !== null) {
      meta.content = THEME_COLORS[resolved];
    }
  }

  return resolved;
};

export const setThemePreference = (preference: ThemePreference): ResolvedTheme => {
  try {
    if (preference === "system") {
      globalThis.localStorage?.removeItem(THEME_STORAGE_KEY);
    } else {
      globalThis.localStorage?.setItem(THEME_STORAGE_KEY, preference);
    }
  } catch {
    // Storage may be blocked in restricted browsing contexts.
  }

  const resolved = applyTheme(preference);

  globalThis.dispatchEvent?.(
    new CustomEvent(THEME_CHANGE_EVENT, {
      detail: { preference, resolved },
    }),
  );

  return resolved;
};

export const nextThemePreference = (current: ThemePreference): ThemePreference => {
  if (current === "system") {
    return "light";
  }

  if (current === "light") {
    return "dark";
  }

  return "system";
};

export interface ThemeChangeDetail {
  readonly preference: ThemePreference;
  readonly resolved: ResolvedTheme;
}

const isThemeChangeDetail = (detail: unknown): detail is ThemeChangeDetail =>
  typeof detail === "object" &&
  detail !== null &&
  "preference" in detail &&
  "resolved" in detail &&
  (detail.preference === "light" ||
    detail.preference === "dark" ||
    detail.preference === "system") &&
  (detail.resolved === "light" || detail.resolved === "dark");

export const subscribeTheme = (listener: (detail: ThemeChangeDetail) => void): (() => void) => {
  const notify = () => {
    const preference = getThemePreference();
    const resolved = applyTheme(preference);

    listener({ preference, resolved });
  };

  const onCustom = (event: Event) => {
    const detail: unknown = event instanceof CustomEvent ? event.detail : undefined;

    if (isThemeChangeDetail(detail)) {
      listener({
        preference: detail.preference,
        resolved: detail.resolved,
      });

      return;
    }

    listener({
      preference: getThemePreference(),
      resolved: getResolvedTheme(),
    });
  };

  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === THEME_STORAGE_KEY) {
      notify();
    }
  };

  globalThis.addEventListener?.(THEME_CHANGE_EVENT, onCustom);
  globalThis.addEventListener?.("storage", onStorage);

  const media = globalThis.matchMedia?.("(prefers-color-scheme: dark)") ?? null;

  const onMedia = () => {
    if (getThemePreference() === "system") {
      notify();
    }
  };

  media?.addEventListener("change", onMedia);

  return () => {
    globalThis.removeEventListener?.(THEME_CHANGE_EVENT, onCustom);
    globalThis.removeEventListener?.("storage", onStorage);
    media?.removeEventListener("change", onMedia);
  };
};

/**
 * Tiny synchronous inline script placed in `<head>` before stylesheets so
 * light/dark tokens apply before first paint with zero FOUC.
 */
export const themeInitScript = `(()=>{try{var k="${THEME_STORAGE_KEY}",r=document.documentElement,p=localStorage.getItem(k);p=p==="light"||p==="dark"?p:"system";var d=p==="dark"||(p==="system"&&matchMedia("(prefers-color-scheme: dark)").matches),t=d?"dark":"light";r.classList.toggle("dark",d);r.dataset.theme=t;r.dataset.themePreference=p;r.style.colorScheme=t;var m=document.querySelector('meta[name="theme-color"]');if(m)m.content=d?"${THEME_COLORS.dark}":"${THEME_COLORS.light}";}catch{}})();`;
