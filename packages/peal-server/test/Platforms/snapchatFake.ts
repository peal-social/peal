import { createDecipheriv } from "node:crypto";
import type * as Schema from "effect/Schema";
import type { Handler, Incoming, Reply } from "./fakeServers.ts";

// Snap's accounts host (OAuth) and Business API (the Public Profile API)
// as their pages document them, for one profile: the token exchange and
// refresh, `my_profile`, a media object made with its key and IV, its
// encrypted parts sent as multipart forms (`action=ADD`, `part_number`,
// `file`) and finished (`action=FINALIZE`), and Post Spotlight. Every
// Business API answer carries `request_status`. The fake decrypts what it
// was sent, so a test reads the video back. Synthetic data only.

export const snapAccounts = "https://accounts.snapchat.com";
export const snapApi = "https://businessapi.snapchat.com";
export const profileId = "5f0c2e3a-1b2c-4d5e-8f90-a1b2c3d4e5f6";

/** A media object the fake holds. */
export interface SnapMedia {
  readonly mediaId: string;
  readonly key: Buffer;
  readonly iv: Buffer;
  readonly parts: Array<{ readonly number: number; readonly bytes: Buffer }>;
  finalized: boolean;
}

export interface SnapchatFakeOptions {
  /** `my_profile` answers this instead of the profile. */
  readonly profile?: "none" | "forbidden";
  /** `add_path` on another origin, as an answer must never send the token. */
  readonly foreignPath?: boolean;
  /** The refresh answers no refresh token. */
  readonly refreshWithoutToken?: boolean;
}

const success = (rest: Readonly<Record<string, Schema.Json>>): Reply => ({
  status: 200,
  body: { request_status: "SUCCESS", request_id: "synthetic-request", ...rest },
});
const error = (status: number, code: string): Reply => ({
  status,
  body: {
    request_status: "ERROR",
    request_id: "synthetic-request",
    error_code: code,
    debug_message: "synthetic, never read",
    display_message: "synthetic",
  },
});

/** A multipart form's fields and its file, read from the bytes. */
const formOf = (request: Incoming) => {
  const boundary =
    /boundary=(?<b>[^;]+)/u.exec(request.headers["content-type"] ?? "")?.groups?.["b"] ?? "";
  const body = Buffer.from(request.bytes);
  const fields = new Map<string, string>();
  let file: Buffer | null = null;
  const delimiter = Buffer.from(`--${boundary}`);
  let at = body.indexOf(delimiter);
  while (at !== -1) {
    const next = body.indexOf(delimiter, at + delimiter.length);
    if (next === -1) break;
    const part = body.subarray(at + delimiter.length + 2, next - 2);
    const split = part.indexOf("\r\n\r\n");
    const head = part.subarray(0, split).toString("latin1");
    const content = part.subarray(split + 4);
    const name = /name="(?<n>[^"]+)"/u.exec(head)?.groups?.["n"] ?? "";
    if (head.includes("filename=")) file = Buffer.from(content);
    else fields.set(name, content.toString("utf8"));
    at = next;
  }
  return { fields, file };
};

export const fakeSnapchat = (options: SnapchatFakeOptions = {}) => {
  let issued = 0;
  let access = "";
  let refresh = "";
  const media: Array<SnapMedia> = [];
  const spotlights: Array<Schema.JsonObject> = [];
  interface SnapTokenBody {
    readonly access_token: string;
    readonly token_type: "Bearer";
    readonly expires_in: number;
    readonly scope: string;
    refresh_token?: string;
  }
  const issue = () => {
    issued += 1;
    access = `synthetic-snap-access-${issued}`;
    const body: SnapTokenBody = {
      access_token: access,
      token_type: "Bearer",
      expires_in: 3600,
      scope: "snapchat-profile-api",
    };
    if (!(issued > 1 && options.refreshWithoutToken === true)) {
      refresh = `synthetic-snap-refresh-${issued}`;
      body.refresh_token = refresh;
    }
    return body;
  };

  const accounts: Handler = (request) => {
    const form = new URLSearchParams(request.text);
    if (request.path !== "/login/oauth2/access_token") return { status: 404 };
    if (form.get("client_id") !== "synthetic-snap-client")
      return { status: 401, body: { error: "invalid_client" } };
    if (form.get("grant_type") === "authorization_code") {
      return form.get("code") === "synthetic-code"
        ? { status: 200, body: issue() }
        : { status: 400, body: { error: "invalid_grant" } };
    }
    return form.get("refresh_token") === refresh
      ? { status: 200, body: issue() }
      : { status: 400, body: { error: "invalid_grant" } };
  };

  const api: Handler = (request) => {
    // Snap's gateway answers a bad token a bare 401, no envelope.
    if ((request.headers["authorization"] ?? "") !== `Bearer ${access}`) return { status: 401 };
    if (request.path === "/v1/public_profiles/my_profile") {
      if (options.profile === "forbidden") return { status: 403 };
      if (options.profile === "none") return error(404, "PROFILE_NOT_FOUND");
      return success({
        public_profile: {
          id: profileId,
          display_name: "Synthetic Profile",
          snap_user_name: "synthetic.snap",
          logo_urls: { manage_profile_logo_url: "https://logo.snapchat.test/synthetic.png" },
        },
      });
    }
    const base = `/v1/public_profiles/${profileId}`;
    if (request.path === `${base}/media`) {
      const body = request.json as {
        readonly key: string;
        readonly iv: string;
        readonly type: string;
      };
      const mediaId = `00000000-0000-4000-8000-00000000000${media.length + 1}`;
      media.push({
        mediaId,
        key: Buffer.from(body.key, "base64"),
        iv: Buffer.from(body.iv, "base64"),
        parts: [],
        finalized: false,
      });
      const path = `${base}/media/${mediaId}/multipart-upload`;
      return success({
        media_id: mediaId,
        add_path: options.foreignPath === true ? `https://elsewhere.example${path}` : path,
        finalize_path: path,
      });
    }
    const upload = new RegExp(`^${base}/media/(?<id>[\\w-]+)/multipart-upload$`, "u").exec(
      request.path,
    );
    if (upload !== null) {
      const object = media.find((each) => each.mediaId === upload.groups?.["id"]);
      if (object === undefined) return error(404, "MEDIA_NOT_FOUND");
      const { fields, file } = formOf(request);
      if (fields.get("action") === "ADD" && file !== null) {
        object.parts.push({ number: Number(fields.get("part_number")), bytes: file });
        return success({});
      }
      if (fields.get("action") === "FINALIZE") {
        object.finalized = true;
        return success({});
      }
      return error(400, "INVALID_ACTION");
    }
    if (request.path === `${base}/spotlights`) {
      const body = request.json as Schema.JsonObject;
      const object = media.find((each) => each.mediaId === body["media_id"]);
      if (object === undefined || !object.finalized) return error(400, "MEDIA_NOT_READY");
      spotlights.push(body);
      return success({ spotlight_id: `synthetic-spotlight-${spotlights.length}` });
    }
    return error(404, "NOT_FOUND");
  };

  return {
    servers: { [snapAccounts]: accounts, [snapApi]: api },
    media: () => media,
    spotlights: () => spotlights,
    /** A media object's parts, in order, joined and decrypted. */
    decrypted: (object: SnapMedia) => {
      const decipher = createDecipheriv("aes-256-cbc", object.key, object.iv);
      const joined = Buffer.concat(
        object.parts.toSorted((a, b) => a.number - b.number).map((part) => part.bytes),
      );
      return Buffer.concat([decipher.update(joined), decipher.final()]);
    },
    revoke: () => void (access = "revoked"),
  };
};
