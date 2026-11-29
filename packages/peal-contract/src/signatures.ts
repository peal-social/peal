import { Schema } from "effect";
import {
  HttpApiEndpoint,
  HttpApiGroup,
  HttpApiSchema,
  OpenApi,
} from "effect/http-api";

import { Authentication } from "./authentication.ts";
import { docsLink } from "./docs-link.ts";
import { Forbidden } from "./forbidden.ts";
import { InstantSchema } from "./instant.ts";
import { PlatformSchema } from "./platform.ts";
import { SignatureNameTaken } from "./signature-name-taken.ts";
import { SignatureNotFound } from "./signature-not-found.ts";
import { TooManySignatures } from "./too-many-signatures.ts";
import { UnknownChannels } from "./unknown-channels.ts";
import { WorkspaceAccess } from "./workspace-access.ts";
import { workspaceHeaders } from "./workspace-header.ts";

/** The longest name a signature has. */
export const maxSignatureNameLength = 60;

/** The longest text a signature adds to a post. */
export const maxSignatureLength = 2000;

/** The most signatures a workspace keeps. */
export const maxSignaturesPerWorkspace = 50;

const isTrimmed = Schema.makeFilter((text: string) => text === text.trim(), {
  expected: "text without spaces around it",
});

const nul = String.fromCodePoint(0);

export const SignatureScopeSchema = Schema.Union([
  Schema.TaggedStruct("workspace", {}),
  Schema.TaggedStruct("platform", {
    platform: PlatformSchema.annotateKey({
      description: "The platform whose channels it is meant for.",
    }),
  }),
  Schema.TaggedStruct("channel", {
    channelId: Schema.String.annotate({ format: "uuid" }).annotateKey({
      description:
        "The id of the channel it is meant for, as `channels.list` answers it.",
    }),
  }),
]).annotate({
  description:
    "What a signature is meant for: every channel of the workspace (`workspace`), those of one `platform`, or one `channel`.",
  identifier: "SignatureScope",
});

export type SignatureScope = typeof SignatureScopeSchema.Type;

export const SignatureSchema = Schema.Struct({
  createdAt: InstantSchema.annotateKey({
    description: "When the signature was created, in UTC (ISO 8601).",
  }),
  id: Schema.String.annotate({ format: "uuid" }).annotateKey({
    description: "The signature's id.",
  }),
  isDefault: Schema.Boolean.annotateKey({
    description:
      "Whether new posts that ask for the default signatures (`defaultSignatures`) take it, in its scope. A scope has one default at most.",
  }),
  name: Schema.String.annotateKey({
    description:
      "The signature's name. No other signature of the workspace has it, whatever its case.",
  }),
  scope: SignatureScopeSchema.annotateKey({
    description: "What it is meant for.",
  }),
  text: Schema.String.annotateKey({
    description: "The text it puts under a post's text, after a blank line.",
  }),
}).annotate({
  description:
    "A block of text a workspace keeps to end its posts with. Once added, it is text of the post, counted against each platform's limit.",
  identifier: "Signature",
});

export type Signature = typeof SignatureSchema.Type;

export const SignatureDetailsSchema = Schema.Struct({
  isDefault: Schema.optionalKey(Schema.Boolean).annotateKey({
    description:
      "True to make it the default of its scope, instead of the one that was. Left out, it is no default.",
  }),
  name: Schema.String.check(
    Schema.isBetweenLength(1, maxSignatureNameLength),
    isTrimmed,
    Schema.makeFilter(
      (name: string) => !/[\p{Cc}\u202A-\u202E\u2066-\u2069]/u.test(name),
      {
        expected:
          "a name on one line, without control characters or marks that override its direction",
      }
    )
  ).annotateKey({
    description: `The signature's name: ${String(maxSignatureNameLength)} characters at most, on one line, with no spaces at either end. No other signature of the workspace may have it, whatever its case.`,
  }),
  scope: Schema.optionalKey(SignatureScopeSchema).annotateKey({
    description: "What it is meant for. Left out, the whole workspace.",
  }),
  text: Schema.String.check(
    Schema.isBetweenLength(1, maxSignatureLength),
    isTrimmed,
    Schema.makeFilter(
      (text: string) => !text.includes(nul) && text.isWellFormed(),
      {
        expected: "text without NUL characters or unpaired surrogates",
      }
    )
  ).annotateKey({
    description: `The text it adds, 1 to ${String(maxSignatureLength)} characters, with no spaces at either end.`,
  }),
}).annotate({
  description:
    "A signature's name, text, scope and default, as a member writes them.",
  identifier: "SignatureDetails",
});

export type SignatureDetails = typeof SignatureDetailsSchema.Type;

// What a signature's text is compared by: composed alike, whatever the
// spaces a text ends with.
const settled = (value: string) => value.normalize("NFC").trimEnd();

/**
 * The text with the signature under it, a blank line between them, as the
 * server writes it: a text that already ends with the signature stays as
 * it is, so a signature is never added twice. For clients that insert one
 * while a post is written.
 */
export const signedText = (text: string, signature: string): string => {
  if (settled(text).endsWith(settled(signature))) {
    return text;
  }

  const body = text.trimEnd();

  return body === "" ? signature : `${body}\n\n${signature}`;
};

const signature = {
  signatureId: Schema.String.annotate({
    description: "The signature's id, as `posts.signatures.list` answers it.",
    format: "uuid",
  }),
};

/** A workspace's signatures: the text it ends its posts with. */
export class SignaturesApi extends HttpApiGroup.make("posts.signatures")
  .add(
    HttpApiEndpoint.get("list", "/", {
      error: Forbidden,
      headers: workspaceHeaders,

      success: Schema.Array(SignatureSchema),
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Lists the workspace's signatures, oldest first. Needs post:read.",
        externalDocs: docsLink(
          "/guides/posts/organise",
          "Tags, signatures and channel sets"
        ),
        summary: "List signatures",
      })
    ),
    HttpApiEndpoint.post("create", "/", {
      error: [
        Forbidden,
        SignatureNameTaken,
        TooManySignatures,
        UnknownChannels,
      ],
      headers: workspaceHeaders,

      payload: SignatureDetailsSchema,
      success: SignatureSchema.pipe(HttpApiSchema.status(201)),
    }).annotateMerge(
      OpenApi.annotations({
        description: `Adds a signature to the workspace: a name no other signature of the workspace has whatever its case, a text of ${maxSignatureLength} characters at most, and the \`scope\` it is meant for (the whole \`workspace\`, a \`platform\`, or one \`channel\` of the workspace). With \`isDefault\`, new posts that ask for the default signatures take it in its scope, and the signature that was the default of that scope is one no longer. A signature is text of the post once added: it counts against each platform's limit when the post is scheduled. A workspace keeps ${maxSignaturesPerWorkspace} signatures at most. Needs post:update, and channel:read for a channel's.`,
        externalDocs: docsLink(
          "/guides/posts/organise",
          "Tags, signatures and channel sets"
        ),
        summary: "Create a signature",
      })
    ),
    HttpApiEndpoint.put("update", "/:signatureId", {
      error: [
        Forbidden,
        SignatureNotFound,
        SignatureNameTaken,
        UnknownChannels,
      ],
      headers: workspaceHeaders,
      params: signature,
      payload: SignatureDetailsSchema,
      success: SignatureSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Replaces a signature's name, text, scope and whether it is a default. Posts that already hold its text keep it as it was. Needs post:update, and channel:read for a channel's.",
        externalDocs: docsLink(
          "/guides/posts/organise",
          "Tags, signatures and channel sets"
        ),
        summary: "Update a signature",
      })
    ),
    HttpApiEndpoint.delete("delete", "/:signatureId", {
      error: [Forbidden, SignatureNotFound],
      headers: workspaceHeaders,
      params: signature,
      success: HttpApiSchema.NoContent,
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Deletes a signature. Posts that already hold its text keep it. Needs post:update.",
        externalDocs: docsLink(
          "/guides/posts/organise",
          "Tags, signatures and channel sets"
        ),
        summary: "Delete a signature",
      })
    )
  )
  .middleware(WorkspaceAccess)
  .middleware(Authentication)
  .prefix("/api/v1/posts/signatures") {}
