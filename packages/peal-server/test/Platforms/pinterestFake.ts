import type * as Schema from "effect/Schema";
import type { Handler, Incoming, Reply } from "./fakeServers.ts";

// Pinterest's API v5 for one account, as its API description gives it:
// the authorization code exchanged with the app's Basic credentials, a
// continuous refresh token that works once, the account, Pins made on a
// board the account has (images fetched from the address given, a video
// registered, sent to the object store with its form fields, then
// processed), the board's Pins listed by page, deletion, a Pin's
// analytics, boards and sections. Errors are Pinterest's JSON (`code`,
// `message`). Synthetic data only.

export interface FakePin {
  readonly id: string;
  readonly body: Schema.JsonObject;
  readonly createdAt: string;
}

const error = (status: number, code: number): Reply => ({
  status,
  body: { code, message: "synthetic message" },
});

export const fakePinterest = (app: { readonly id: string; readonly secret: string }) => {
  let issued = 0;
  let access = new Set<string>();
  let refresh = "";
  let nextPin = 900_000;
  let processingPolls = 0;
  const codes = new Map<string, string>();
  const pins: Array<FakePin> = [];
  const media = new Map<
    string,
    {
      uploaded: number;
      polls: number;
      fields: Record<string, string>;
      streamed?: Incoming["streamed"];
    }
  >();
  const basic = `Basic ${Buffer.from(`${app.id}:${app.secret}`).toString("base64")}`;

  const issue = () => {
    issued += 1;
    const token = `synthetic-pinterest-access-${issued}`;
    access.add(token);
    refresh = `synthetic-pinterest-refresh-${issued}`;
    return {
      access_token: token,
      refresh_token: refresh,
      response_type: "authorization_code",
      token_type: "bearer",
      expires_in: 2_592_000,
      refresh_token_expires_in: 5_184_000,
      scope: "boards:read,boards:write,pins:read,pins:write,user_accounts:read",
    };
  };
  const authorized = (request: Incoming) =>
    access.has((request.headers["authorization"] ?? "").replace(/^Bearer /u, ""));

  const apiHandler: Handler = (request) => {
    const { method, path } = request;
    if (method === "POST" && path === "/v5/oauth/token") {
      if (request.headers["authorization"] !== basic)
        return { status: 401, body: { code: 1, message: "synthetic" } };
      const fields = new URLSearchParams(request.text);
      if (fields.get("grant_type") === "authorization_code") {
        const redirect = codes.get(fields.get("code") ?? "");
        codes.delete(fields.get("code") ?? "");
        if (redirect === undefined || redirect !== fields.get("redirect_uri")) return error(400, 1);
        return { status: 200, body: issue() };
      }
      if (fields.get("grant_type") === "refresh_token") {
        if (fields.get("refresh_token") !== refresh) return error(400, 1);
        return { status: 200, body: issue() };
      }
      return error(400, 1);
    }
    if (!authorized(request)) return error(401, 2);
    if (method === "GET" && path === "/v5/user_account") {
      return {
        status: 200,
        body: {
          account_type: "BUSINESS",
          id: "77001",
          username: "synthetic_pins",
          business_name: "Synthetic Pins",
          profile_image: "https://i.pinimg.test/p.jpg",
          follower_count: 321,
          following_count: 12,
          pin_count: 45,
        },
      };
    }
    if (method === "POST" && path === "/v5/media") {
      const id = String(5_000 + media.size + 1);
      // One field the API description does not list, which the upload must send all the same.
      const fields = {
        key: `uploads/${id}`,
        policy: "synthetic-policy",
        "x-amz-signature": "synthetic-signature",
        "x-amz-meta-synthetic": "kept",
      };
      media.set(id, { uploaded: 0, polls: 0, fields });
      return {
        status: 201,
        body: {
          media_id: id,
          media_type: "video",
          upload_url: "https://uploads.pinterest.test/",
          upload_parameters: fields,
        },
      };
    }
    const status = /^\/v5\/media\/(\d+)$/u.exec(path);
    if (method === "GET" && status !== null) {
      const found = media.get(status[1] ?? "");
      if (found === undefined) return error(404, 3);
      found.polls += 1;
      const state =
        found.uploaded === 0
          ? "registered"
          : found.polls > processingPolls
            ? "succeeded"
            : "processing";
      return { status: 200, body: { media_id: status[1], media_type: "video", status: state } };
    }
    if (method === "POST" && path === "/v5/pins") {
      const body = request.json as Schema.JsonObject & {
        board_id: string;
        media_source: { source_type: string; media_id?: string };
      };
      if (body.board_id !== "1001") return error(404, 2_001);
      if (
        body.media_source.source_type === "video_id" &&
        media.get(body.media_source.media_id ?? "")?.uploaded === 0
      )
        return error(400, 3_001);
      nextPin += 1;
      const pin: FakePin = {
        id: String(nextPin),
        body,
        createdAt: new Date().toISOString().replace(/\.\d+Z$/u, "Z"),
      };
      pins.push(pin);
      return {
        status: 201,
        body: { id: pin.id, board_id: body.board_id, created_at: pin.createdAt },
      };
    }
    const boardPins = /^\/v5\/boards\/(\d+)(?:\/sections\/(\d+))?\/pins$/u.exec(path);
    if (method === "GET" && boardPins !== null) {
      const listed = pins
        .filter(
          (pin) =>
            pin.body["board_id"] === boardPins[1] &&
            (boardPins[2] === undefined || pin.body["board_section_id"] === boardPins[2]),
        )
        .toReversed()
        .map((pin) => {
          const source = pin.body["media_source"] as { source_type: string };
          const mediaType =
            source.source_type === "video_id"
              ? "video"
              : source.source_type === "multiple_image_urls"
                ? "multiple_images"
                : "image";
          return {
            id: pin.id,
            created_at: pin.createdAt,
            title: pin.body["title"] ?? null,
            description: pin.body["description"] ?? null,
            link: pin.body["link"] ?? null,
            media: { media_type: mediaType },
          };
        });
      return { status: 200, body: { items: listed, bookmark: null } };
    }
    const one = /^\/v5\/pins\/(\d+)$/u.exec(path);
    if (method === "DELETE" && one !== null) {
      const index = pins.findIndex((pin) => pin.id === one[1]);
      if (index === -1) return error(404, 50);
      pins.splice(index, 1);
      return { status: 204 };
    }
    const analytics = /^\/v5\/pins\/(\d+)\/analytics$/u.exec(path);
    if (method === "GET" && analytics !== null) {
      if (!pins.some((pin) => pin.id === analytics[1])) return error(404, 50);
      // Pinterest takes the metrics as one comma-separated list (`explode: false`).
      const metrics = request.query.getAll("metric_types");
      if (metrics.length !== 1 || !(metrics[0] ?? "").includes(",")) return error(400, 1);
      return {
        status: 200,
        body: {
          all: {
            daily_metrics: [],
            summary_metrics: { IMPRESSION: 410, SAVE: 6 },
            lifetime_metrics: { TOTAL_COMMENTS: 2, TOTAL_REACTIONS: 11 },
          },
        },
      };
    }
    if (method === "GET" && path === "/v5/boards") {
      const bookmark = request.query.get("bookmark");
      return bookmark === null
        ? {
            status: 200,
            body: {
              items: [{ id: "1001", name: "Synthetic board", privacy: "PUBLIC" }],
              bookmark: "synthetic-next",
            },
          }
        : bookmark === "synthetic-next"
          ? {
              status: 200,
              body: {
                items: [{ id: "1002", name: "Secret board", privacy: "SECRET" }],
                bookmark: null,
              },
            }
          : error(400, 1);
    }
    if (method === "GET" && path === "/v5/boards/1001/sections") {
      return {
        status: 200,
        body: {
          items: [
            { id: "2001", name: "Synthetic section" },
            { id: null, name: "No id" },
          ],
          bookmark: null,
        },
      };
    }
    return error(404, 1);
  };

  /** The object store's form upload: fields in order, then the file; 204. */
  const storeHandler: Handler = (request) => {
    if (request.method !== "POST") return { status: 405 };
    const key = /name="key"\r\n\r\n([^\r]+)/u.exec(request.text)?.[1] ?? "";
    const found = [...media.values()].find((each) => each.fields["key"] === key);
    const sent = (name: string) => request.text.includes(`name="${name}"`);
    if (found === undefined || !Object.keys(found.fields).every(sent) || !sent("file"))
      return { status: 400 };
    found.uploaded = request.bytes.byteLength;
    found.streamed = request.streamed;
    return { status: 204 };
  };

  return {
    apiHandler,
    storeHandler,
    approve: (url: string) => {
      const at = new URL(url);
      const code = `synthetic-pinterest-code-${codes.size + 1}`;
      codes.set(code, at.searchParams.get("redirect_uri") ?? "");
      return { code, scope: at.searchParams.get("scope") ?? "" };
    },
    expire: () => {
      access = new Set();
    },
    processFor: (polls: number) => {
      processingPolls = polls;
    },
    pins: () => pins,
    media: () => media,
  };
};
