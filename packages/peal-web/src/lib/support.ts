// Self-contained Crisp support chat loader and public help resource links.
// Crisp's script never loads until the signed-in person explicitly opens Support
// (and is never offered while staff act as another person).

export const HELP_LINKS = {
  docs: "https://docs.peal.social",
  status: "https://status.peal.social",
  discord: "https://discord.gg/VBZ5pPT9ss",
  changelog: "https://peal.social/changelog",
  supportFallback: "mailto:hello@peal.social",
} as const;

const CRISP_SCRIPT_URL = "https://client.crisp.chat/l.js";
const CRISP_COOKIE_PREFIX = "crisp-client/session/";
const CRISP_COOKIE_SECONDS = 183 * 86_400;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

type CrispCommand = readonly unknown[];

interface CrispQueue {
  readonly is?: (key: string) => boolean;
  readonly push: (command: CrispCommand) => void;
}

declare global {
  interface Window {
    $crisp?: CrispQueue;
    CRISP_COOKIE_EXPIRE?: number;
    CRISP_RUNTIME_CONFIG?: { locale?: string };
    CRISP_WEBSITE_ID?: string;
  }
}

export interface SupportIdentity {
  readonly userId: string;
  readonly workspaceSlug: string;
  readonly email: string;
  readonly name: string;
  readonly impersonatedBy: string | null;
}

/** Validates and normalizes an optional Crisp website UUID. */
export const normalizeCrispWebsiteId = (raw: string | null | undefined): string | null => {
  if (raw === null || raw === undefined) {
    return null;
  }
  const trimmed = raw.trim().toLowerCase();
  return UUID_PATTERN.test(trimmed) ? trimmed : null;
};

/** Reads the server-injected Crisp website ID from `<meta name="peal-crisp-website-id">`. */
export const readCrispWebsiteId = (): string | null => {
  if (typeof globalThis.document === "undefined") {
    return null;
  }
  const raw = globalThis.document
    .querySelector('meta[name="peal-crisp-website-id"]')
    ?.getAttribute("content");
  return normalizeCrispWebsiteId(raw);
};

let crispState: "idle" | "loading" | "ready" | "failed" = "idle";
let openWhenReady = false;
let resetPending = false;
let listenersRegistered = false;
let pendingPerson: SupportIdentity | null = null;
let lastPerson: SupportIdentity | null = null;

/** Resets module-level Crisp state between isolated DOM unit tests. */
export const resetSupportStateForTests = (): void => {
  crispState = "idle";
  openWhenReady = false;
  resetPending = false;
  listenersRegistered = false;
  pendingPerson = null;
  lastPerson = null;
};

const crispQueue = (): CrispQueue => {
  if (globalThis.window.$crisp !== undefined) {
    return globalThis.window.$crisp;
  }
  const pending: CrispCommand[] = [];
  globalThis.window.$crisp = pending;
  return pending;
};

const pushCrisp = (...command: unknown[]): void => {
  crispQueue().push(command);
};

const showCrisp = (): void => {
  pushCrisp("do", "chat:show");
  pushCrisp("do", "chat:open");
};

const closeAndResetCrisp = (): void => {
  pushCrisp("do", "chat:close");
  pushCrisp("do", "chat:hide");
  pushCrisp("do", "session:reset");
};

const applyPersonIdentity = (person: SupportIdentity): void => {
  lastPerson = person;
  pushCrisp("set", "user:email", [person.email]);
  pushCrisp("set", "user:nickname", [person.name]);
  pushCrisp("set", "session:data", [
    [
      ["user_id", person.userId],
      ["workspace", person.workspaceSlug],
    ],
  ]);
};

/**
 * Triggers the `mailto:` support fallback via top-level navigation rather than
 * `window.open(..., "_blank")`, avoiding orphaned `about:blank` tabs in Chrome/Safari.
 */
const openSupportFallback = (): void => {
  if (typeof globalThis.location === "undefined") {
    return;
  }
  globalThis.location.href = HELP_LINKS.supportFallback;
};

/**
 * Opens Crisp support chat on demand when `PEAL_CRISP_WEBSITE_ID` is configured
 * and the person is not being impersonated. Falls back to `mailto:hello@peal.social`
 * on self-hosted / local instances without Crisp configured or when blocked.
 */
export const openSupportChat = (person: SupportIdentity | null): void => {
  if (typeof globalThis.window === "undefined" || typeof globalThis.document === "undefined") {
    return;
  }
  const websiteId = readCrispWebsiteId();
  if (websiteId === null || person?.impersonatedBy != null) {
    openSupportFallback();
    return;
  }

  if (crispState === "ready") {
    if (person !== null) {
      if (lastPerson !== null && lastPerson.userId !== person.userId) {
        pushCrisp("do", "session:reset");
      }
      applyPersonIdentity(person);
    } else if (lastPerson !== null) {
      lastPerson = null;
      pushCrisp("do", "session:reset");
    }
    showCrisp();
    return;
  }

  if (crispState === "failed") {
    crispState = "idle";
    for (const el of globalThis.document.querySelectorAll(`script[src="${CRISP_SCRIPT_URL}"]`)) {
      el.remove();
    }
  }

  if (pendingPerson !== null && (person === null || pendingPerson.userId !== person.userId)) {
    resetPending = true;
  }
  pendingPerson = person;
  openWhenReady = true;
  if (crispState === "loading") {
    return;
  }

  crispState = "loading";
  globalThis.window.CRISP_COOKIE_EXPIRE = CRISP_COOKIE_SECONDS;
  globalThis.window.CRISP_WEBSITE_ID = websiteId;
  globalThis.window.CRISP_RUNTIME_CONFIG = { locale: "en" };
  pushCrisp("safe", true);
  pushCrisp("do", "chat:hide");
  if (!listenersRegistered) {
    listenersRegistered = true;
    pushCrisp("on", "session:loaded", () => {
      crispState = "ready";
      if (resetPending) {
        resetPending = false;
        closeAndResetCrisp();
        if (!openWhenReady) {
          pendingPerson = null;
          return;
        }
      }
      if (pendingPerson !== null) {
        const nextPerson = pendingPerson;
        pendingPerson = null;
        applyPersonIdentity(nextPerson);
      } else if (lastPerson !== null) {
        // Re-assert active person identity idempotently if Crisp emits a subsequent
        // `session:loaded` after an inline `session:reset`.
        applyPersonIdentity(lastPerson);
      }
      if (openWhenReady) {
        openWhenReady = false;
        showCrisp();
      }
    });
    pushCrisp("on", "chat:closed", () => {
      pushCrisp("do", "chat:hide");
    });
  }

  const script = globalThis.document.createElement("script");
  script.src = CRISP_SCRIPT_URL;
  script.async = true;
  script.addEventListener("error", () => {
    const shouldFallback = openWhenReady;
    crispState = "failed";
    openWhenReady = false;
    resetPending = false;
    pendingPerson = null;
    if (shouldFallback) {
      openSupportFallback();
    }
  });
  globalThis.document.head.append(script);
};

/**
 * Closes, hides, and resets any active or loading Crisp session and expires
 * Crisp session cookies on SPA sign-out or cross-user switch.
 */
export const forgetCrispConversation = (): void => {
  openWhenReady = false;
  pendingPerson = null;
  lastPerson = null;
  if (typeof globalThis.window === "undefined" || typeof globalThis.document === "undefined") {
    return;
  }
  if (crispState === "ready") {
    resetPending = false;
    closeAndResetCrisp();
  } else {
    if (crispState === "loading") {
      resetPending = true;
    }
    // Strip any unconsumed identity/show commands queued before `l.js` runs
    // (including after a failed load), preserving lifecycle hooks (`on`) and `safe` mode.
    const queue = globalThis.window.$crisp;
    if (Array.isArray(queue)) {
      const retained = queue.filter((entry) => {
        if (!Array.isArray(entry)) {
          return false;
        }
        const op = entry[0];
        return op === "safe" || op === "on";
      });
      queue.length = 0;
      for (const entry of retained) {
        queue.push(entry);
      }
      if (crispState === "loading") {
        queue.push(["do", "chat:hide"]);
      }
    }
  }
  const hostname = typeof globalThis.location === "undefined" ? "" : globalThis.location.hostname;
  const hostLabels = hostname === "" ? [] : hostname.split(".");
  for (const pair of globalThis.document.cookie.split(";")) {
    const eq = pair.indexOf("=");
    if (eq <= 0) {
      continue;
    }
    const rawName = pair.slice(0, eq).trim();
    let decodedName = rawName;
    try {
      decodedName = decodeURIComponent(rawName);
    } catch {
      // Keep raw name if malformed.
    }
    if (!decodedName.startsWith(CRISP_COOKIE_PREFIX)) {
      continue;
    }
    globalThis.document.cookie = `${rawName}=; path=/; expires=Thu, 01 Jan 1970 00:00:00 GMT; max-age=-1`;
    for (let i = 0; i < hostLabels.length - 1; i += 1) {
      const domain = hostLabels.slice(i).join(".");
      globalThis.document.cookie = `${rawName}=; path=/; domain=${domain}; expires=Thu, 01 Jan 1970 00:00:00 GMT; max-age=-1`;
    }
  }
};
