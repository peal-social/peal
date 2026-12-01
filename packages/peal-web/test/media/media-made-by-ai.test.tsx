import { RegistryProvider } from "@effect/atom-react";
import { describe, expect, it } from "@effect/vitest";
import { DateTime, Option } from "effect";
import { AsyncResult } from "effect/reactivity";
import { NextIntlClientProvider } from "next-intl";
import type { AssetRow } from "peal-domain-media/Asset/AssetIndex";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { AddressedThumbnail } from "#components/media/addressed-thumbnail.tsx";
import { MediaCardView } from "#components/media/media-library.tsx";
import { loadMessages } from "#i18n/messages.ts";
import { addressKey, mediaAddress } from "#media/atoms.ts";
import {
  mediaOfRow,
  readAgainIn,
  readsAddress,
  withDetails,
} from "#media/media.ts";
import type { Media } from "#media/media.ts";
import { isMadeByAi, mediaOfDetails } from "#posts/attached-media.ts";

// A file made by AI, as the media model keeps it, and the address a
// member reads it from. Synthetic ids and addresses.

const workspaceId = "00000000-0000-4000-8000-000000000001";
const created = DateTime.makeUnsafe("2026-06-15T07:00:00Z");

const row: AssetRow = {
  aiGenerated: true,
  assetId: MediaAssetId.make("00000000-0000-7000-8000-00000000a001"),
  byteSize: 200_000,
  contentType: "image/png",
  createdAt: created,
  status: "ready",
  workspaceId: WorkspaceId.make(workspaceId),
};

const photo: Media = mediaOfRow(row);

const details = {
  altText: null,
  byteSize: 200_000,
  contentType: "image/png" as const,
  createdAt: created,
  fileName: null,
  metadata: null,
  status: "ready" as const,
};

const render = async (node: ReactNode, address?: string) => {
  const messages = await loadMessages("en");

  return renderToStaticMarkup(
    <RegistryProvider
      initialValues={
        address === undefined
          ? []
          : [
              [
                mediaAddress(addressKey(workspaceId, photo.id)),
                AsyncResult.success(address),
              ],
            ]
      }
    >
      <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
        {node}
      </NextIntlClientProvider>
    </RegistryProvider>
  );
};

describe(isMadeByAi, () => {
  it("reads whether the media model marks the file as made by AI", () => {
    expect(photo.aiGenerated).toBeTruthy();
    expect(isMadeByAi(photo)).toBeTruthy();
    expect(isMadeByAi(mediaOfRow({ ...row, aiGenerated: false }))).toBeFalsy();
  });

  it("takes the mark from a file's details, and keeps it where they say nothing", () => {
    const plain = { ...photo, aiGenerated: false };

    expect(
      withDetails(plain, { ...details, aiGenerated: true }).aiGenerated
    ).toBeTruthy();
    expect(withDetails(photo, details).aiGenerated).toBeTruthy();
    expect(
      Option.map(
        mediaOfDetails(photo.id, { ...details, aiGenerated: true }),
        isMadeByAi
      )
    ).toStrictEqual(Option.some(true));
  });
});

describe(readsAddress, () => {
  it("reads an address for a ready image or video only, and only once", () => {
    expect(readsAddress(photo)).toBeTruthy();
    expect(
      readsAddress({ ...photo, contentType: "video/mp4", kind: "video" })
    ).toBeTruthy();
    expect(readsAddress({ ...photo, status: "pending" })).toBeFalsy();
    expect(
      readsAddress({
        ...photo,
        contentType: "application/pdf",
        kind: "document",
      })
    ).toBeFalsy();
    expect(
      readsAddress({ ...photo, url: "https://bucket.example.test/a001" })
    ).toBeFalsy();
  });
});

describe(readAgainIn, () => {
  it("reads again a minute before the signature lapses, never sooner than a few seconds", () => {
    const now = DateTime.makeUnsafe("2026-06-15T07:00:00Z");

    expect(readAgainIn(DateTime.makeUnsafe("2026-06-15T07:15:00Z"), now)).toBe(
      14 * 60_000
    );
    expect(readAgainIn(DateTime.makeUnsafe("2026-06-15T07:00:30Z"), now)).toBe(
      5000
    );
    expect(readAgainIn(DateTime.makeUnsafe("2026-06-15T06:59:00Z"), now)).toBe(
      5000
    );
  });
});

describe(AddressedThumbnail, () => {
  it("shows a ready image from the address the member reads", async () => {
    const html = await render(
      <AddressedThumbnail
        media={photo}
        sizes="5rem"
        workspaceId={workspaceId}
      />,
      "https://bucket.example.test/read/a001?until=synthetic"
    );

    expect(html).toContain("<img");
    expect(html).toContain("bucket.example.test");
  });

  it("shows the kind's icon while the address is read, and for a document", async () => {
    const reading = await render(
      <AddressedThumbnail
        media={photo}
        sizes="5rem"
        workspaceId={workspaceId}
      />,
      undefined
    );

    const document = await render(
      <AddressedThumbnail
        media={{ ...photo, contentType: "application/pdf", kind: "document" }}
        sizes="5rem"
        workspaceId={workspaceId}
      />,
      undefined
    );

    expect(reading).not.toContain("<img");
    expect(document).not.toContain("<img");
  });
});

describe(MediaCardView, () => {
  it("marks a file made by AI, and no other", async () => {
    const facts = { probe: null, rejection: null };

    const marked = await render(
      <MediaCardView actions={null} facts={facts} media={photo} />
    );

    const plain = await render(
      <MediaCardView
        actions={null}
        facts={facts}
        media={{ ...photo, aiGenerated: false }}
      />
    );

    expect(marked).toContain("Made by AI");
    expect(plain).not.toContain("Made by AI");
  });
});
