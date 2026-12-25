import { afterAll, describe, expect, it } from "bun:test";

import { CHAT_COOKIE_DAYS, openSupportChat } from "../src/lib/support-chat.ts";

interface MockScriptElement {
  addEventListener: () => void;
  async: boolean;
  remove: () => void;
  src: string;
}

const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");

const originalDocument = Object.getOwnPropertyDescriptor(
  globalThis,
  "document"
);

afterAll(() => {
  for (const [name, original] of [
    ["window", originalWindow],
    ["document", originalDocument],
  ] as const) {
    Object.defineProperty(
      globalThis,
      name,
      original ?? { configurable: true, value: undefined, writable: true }
    );
  }
});

describe("support chat cookie configuration", () => {
  it("sets CRISP_COOKIE_DOMAIN, CRISP_COOKIE_EXPIRE, and CRISP_WEBSITE_ID before loading l.js", () => {
    const appended: MockScriptElement[] = [];

    const mockWindow = {
      location: { hostname: "peal.social" },
    };

    const mockDocument = {
      createElement: (): MockScriptElement => ({
        addEventListener: () => {},
        async: false,
        remove: () => {},
        src: "",
      }),
      documentElement: {
        classList: {
          contains: () => false,
        },
      },
      head: {
        append: (node: MockScriptElement) => {
          appended.push(node);
        },
      },
    };

    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: mockWindow,
      writable: true,
    });
    Object.defineProperty(globalThis, "document", {
      configurable: true,
      value: mockDocument,
      writable: true,
    });

    openSupportChat();

    expect(mockWindow).toHaveProperty("CRISP_COOKIE_DOMAIN", "peal.social");
    expect(mockWindow).toHaveProperty(
      "CRISP_COOKIE_EXPIRE",
      CHAT_COOKIE_DAYS * 24 * 60 * 60
    );
    expect(mockWindow).toHaveProperty(
      "CRISP_WEBSITE_ID",
      "4d7aa8f1-6f97-4c6a-bcd8-79850beab6dc"
    );
    expect(appended).toHaveLength(1);
    expect(appended[0]?.src).toBe("https://client.crisp.chat/l.js");
  });
});
