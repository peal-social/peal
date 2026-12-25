/**
 * The support chat, by Crisp, behind Peal's own button.
 *
 * Nothing reaches Crisp until someone opens the chat, or comes back with a conversation Crisp's cookie
 * names. Only then does the page load Crisp's script. Crisp's own button stays hidden, and its window
 * takes Peal's colours in `styles/site.css`. The privacy and cookie policies describe exactly this.
 */
type CrispCommand = readonly unknown[];

/** What Crisp answers when asked for a value. */
type CrispValue = boolean | number | string | null | undefined;

interface CrispQueue {
  readonly get?: (key: string) => CrispValue;
  readonly is?: (key: string) => boolean;
  readonly push: (command: CrispCommand) => void;
}

declare global {
  interface Window {
    $crisp?: CrispQueue;
    CRISP_COOKIE_DOMAIN?: string;
    CRISP_COOKIE_EXPIRE?: number;
    CRISP_RUNTIME_CONFIG?: { readonly locale: string };
    CRISP_WEBSITE_ID?: string;
  }
}

const CRISP_SCRIPT_URL = "https://client.crisp.chat/l.js";

/** Peal's workspace on Crisp. It's public: every page that loads the chat shows it. */
const CRISP_WEBSITE_ID = "4d7aa8f1-6f97-4c6a-bcd8-79850beab6dc";

/** How long the cookie that names a conversation lasts. The cookie policy says the same. */
export const CHAT_COOKIE_DAYS = 183;

export type ChatNews =
  | { readonly kind: "closed" | "failed" | "loading" | "opened" }
  | { readonly count: number; readonly kind: "unread" };

/** How the chat button looks after some news. */
interface ChatButton {
  readonly isBusy: boolean;
  readonly isOpen: boolean;
  readonly label: string;
  readonly showsReply: boolean;
}

export const chatButtonAfter = (
  news: ChatNews,
  wasOpen: boolean
): ChatButton => {
  // An unread count can arrive while the chat is open, and loading doesn't close it.
  const isOpen =
    news.kind === "opened" ||
    (wasOpen && (news.kind === "unread" || news.kind === "loading"));

  const showsReply = news.kind === "unread" && news.count > 0 && !isOpen;

  return {
    isBusy: news.kind === "loading",
    isOpen,
    label: showsReply ? "Chat with us: you have a reply" : "Chat with us",
    showsReply,
  };
};

type ChatState = "failed" | "idle" | "loading" | "ready";

const CONVERSATION_COOKIE = `crisp-client%2Fsession%2F${CRISP_WEBSITE_ID}=`;

/** Whether `cookies`, as in `document.cookie`, names a conversation started earlier. */
export const hasConversation = (cookies: string): boolean =>
  cookies.split(";").some((pair) => {
    const trimmed = pair.trim();

    return (
      trimmed.startsWith(CONVERSATION_COOKIE) &&
      trimmed.length > CONVERSATION_COOKIE.length
    );
  });

let state: ChatState = "idle";

// Crisp reopens a chat left open on an earlier page. It only opens here when someone asks for it.
let asked = false;

let tell: (news: ChatNews) => void = () => {
  // Replaced once the button connects.
};

const push = (...command: readonly unknown[]): void => {
  if (window.$crisp === undefined) {
    // A plain list until Crisp's script starts, which then runs what it holds.
    const pending: CrispCommand[] = [];
    window.$crisp = pending;
  }

  window.$crisp.push(command);
};

const isOpen = (): boolean => window.$crisp?.is?.("chat:opened") === true;

const unreadCount = (): number => {
  const count = Number(window.$crisp?.get?.("chat:unread:count") ?? 0);

  return Number.isInteger(count) && count > 0 ? count : 0;
};

const syncColorMode = (): void => {
  const isDark = document.documentElement.classList.contains("dark");
  push("config", "color:mode", [isDark ? "dark" : "light"]);
};

const show = (): void => {
  const wasOpen = isOpen();

  push("do", "chat:show");
  push("do", "chat:open");

  // Crisp says nothing when the chat was already open.
  if (wasOpen) {
    tell({ kind: "opened" });
  }
};

const closeUnasked = (): void => {
  if (!asked && isOpen()) {
    push("do", "chat:close");
  }
};

const load = (): void => {
  state = "loading";

  // Pins Crisp to the active host, avoiding its `domain-detect` probe cookie and keeping preview or
  // staging subdomains off `.peal.social`. On the apex host `peal.social`, Crisp still emits
  // `domain=peal.social`, which browsers treat as `.peal.social` under RFC 6265 §5.2.3.
  if (window.location.hostname.length > 0) {
    window.CRISP_COOKIE_DOMAIN = window.location.hostname;
  }

  window.CRISP_COOKIE_EXPIRE = CHAT_COOKIE_DAYS * 24 * 60 * 60;
  window.CRISP_RUNTIME_CONFIG = { locale: "en" };
  window.CRISP_WEBSITE_ID = CRISP_WEBSITE_ID;

  push("safe", true);
  push("do", "chat:hide");
  syncColorMode();
  push("on", "session:loaded", () => {
    state = "ready";

    if (asked) {
      show();
    } else {
      closeUnasked();
      tell({ count: unreadCount(), kind: "unread" });
    }
  });
  push("on", "chat:opened", () => {
    if (asked) {
      tell({ kind: "opened" });
    } else {
      closeUnasked();
    }
  });
  push("on", "chat:closed", () => {
    asked = false;
    push("do", "chat:hide");
    tell({ kind: "closed" });
  });
  push("on", "message:received", () => {
    tell({ count: unreadCount(), kind: "unread" });
  });

  const script = document.createElement("script");
  script.async = true;
  script.src = CRISP_SCRIPT_URL;
  script.addEventListener("error", () => {
    script.remove();
    state = "failed";
    asked = false;
    tell({ kind: "failed" });
  });
  document.head.append(script);
};

/** Hears what the chat does. If there's a conversation from an earlier visit, loads it to count replies. */
export const connectSupportChat = (
  listener: (news: ChatNews) => void
): void => {
  tell = listener;
  new MutationObserver(() => {
    if (state === "ready") {
      syncColorMode();
    }
  }).observe(document.documentElement, { attributeFilter: ["class"] });

  if (state === "idle" && hasConversation(document.cookie)) {
    load();
  }
};

export const openSupportChat = (): void => {
  asked = true;

  if (state === "ready") {
    show();
  } else if (state !== "loading") {
    load();
    tell({ kind: "loading" });
  }
};

export const closeSupportChat = (): void => {
  if (state === "ready") {
    push("do", "chat:close");
  }
};
