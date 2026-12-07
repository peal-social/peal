// Dependency-free, strictly typed RFC 8259 JSON parser used by scripts that
// run in CI before `node_modules` is restored (such as `scripts/ci-plan.ts`).

export type JsonValue =
  | string
  | number
  | boolean
  | null
  | readonly JsonValue[]
  | JsonObject;

export interface JsonObject {
  readonly [key: string]: JsonValue;
}

const simpleEscapes = new Map<string, string>([
  ['"', '"'],
  ["/", "/"],
  ["\\", "\\"],
  ["b", "\b"],
  ["f", "\f"],
  ["n", "\n"],
  ["r", "\r"],
  ["t", "\t"],
]);

class JsonCursor {
  readonly text: string;
  index = 0;

  constructor(text: string) {
    this.text = text;
  }

  skipWhitespace(): void {
    while (this.index < this.text.length) {
      const ch = this.text[this.index];

      if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r") {
        this.index += 1;
      } else {
        break;
      }
    }
  }

  peek(): string | undefined {
    this.skipWhitespace();

    return this.text[this.index];
  }

  parseValue(): JsonValue {
    const ch = this.peek();

    if (ch === undefined) {
      throw new SyntaxError("Unexpected end of JSON input");
    }

    if (ch === "{") {
      return this.parseObject();
    }

    if (ch === "[") {
      return this.parseArray();
    }

    if (ch === '"') {
      return this.parseString();
    }

    return this.parsePrimitive(ch);
  }

  parsePrimitive(ch: string): boolean | null | number {
    if (ch === "t" && this.text.startsWith("true", this.index)) {
      this.index += 4;

      return true;
    }

    if (ch === "f" && this.text.startsWith("false", this.index)) {
      this.index += 5;

      return false;
    }

    if (ch === "n" && this.text.startsWith("null", this.index)) {
      this.index += 4;

      return null;
    }

    return this.parseNumber();
  }

  parseDelimited(closing: string, readItem: () => void): void {
    this.index += 1;

    if (this.peek() === closing) {
      this.index += 1;

      return;
    }

    while (true) {
      readItem();
      const next = this.peek();

      if (next === closing) {
        this.index += 1;

        return;
      }

      if (next !== ",") {
        throw new SyntaxError(
          `Expected "," or "${closing}" at offset ${String(this.index)}`
        );
      }

      this.index += 1;
    }
  }

  parseObject(): JsonObject {
    const out: Record<string, JsonValue> = {};

    this.parseDelimited("}", () => {
      if (this.peek() !== '"') {
        throw new SyntaxError(
          `Expected property name at offset ${String(this.index)}`
        );
      }

      const key = this.parseString();

      if (this.peek() !== ":") {
        throw new SyntaxError(`Expected ":" at offset ${String(this.index)}`);
      }

      this.index += 1;
      out[key] = this.parseValue();
    });

    return out;
  }

  parseArray(): readonly JsonValue[] {
    const out: JsonValue[] = [];

    this.parseDelimited("]", () => {
      out.push(this.parseValue());
    });

    return out;
  }

  parseString(): string {
    this.index += 1;
    let out = "";

    while (this.index < this.text.length) {
      const ch = this.text[this.index];
      this.index += 1;

      if (ch === '"') {
        return out;
      }

      out += ch === "\\" ? this.parseEscape() : (ch ?? "");
    }

    throw new SyntaxError("Unterminated JSON string");
  }

  parseEscape(): string {
    const esc = this.text[this.index];
    this.index += 1;

    if (esc === undefined) {
      throw new SyntaxError("Unterminated escape sequence");
    }

    const mapped = simpleEscapes.get(esc);

    if (mapped !== undefined) {
      return mapped;
    }

    if (esc === "u") {
      const hex = this.text.slice(this.index, this.index + 4);

      if (!/^[\da-fA-F]{4}$/u.test(hex)) {
        throw new SyntaxError(`Invalid unicode escape at ${this.index}`);
      }

      this.index += 4;

      return String.fromCodePoint(Number.parseInt(hex, 16));
    }

    throw new SyntaxError(`Invalid escape "\\${esc}"`);
  }

  parseNumber(): number {
    const slice = this.text.slice(this.index);
    const match = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/u.exec(slice);

    if (match === null) {
      throw new SyntaxError(`Unexpected token at offset ${String(this.index)}`);
    }

    this.index += match[0].length;

    return Number(match[0]);
  }
}

export const isJsonObject = (
  value: JsonValue | undefined
): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const isJsonString = (value: JsonValue | undefined): value is string =>
  typeof value === "string";

export const isJsonArray = (
  value: JsonValue | undefined
): value is readonly JsonValue[] => Array.isArray(value);

export const parseJsonObject = (text: string, label: string): JsonObject => {
  const cursor = new JsonCursor(text);
  const value = cursor.parseValue();

  if (cursor.peek() !== undefined) {
    throw new SyntaxError(
      `Trailing content in ${label} at offset ${String(cursor.index)}`
    );
  }

  if (!isJsonObject(value)) {
    throw new TypeError(`${label} must be a JSON object`);
  }

  return value;
};
