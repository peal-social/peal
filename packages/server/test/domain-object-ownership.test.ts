import { describe, expect, it } from "@effect/vitest";
import { Peal } from "@peal/domain";
import { WorkspaceId } from "@peal/shared/Ids";
import * as Schema from "effect/Schema";
import {
  WORKSPACE_KEYED_AGGREGATES,
  domainObjectBelongsToWorkspace,
} from "../src/runtime/DomainObjectOwnership.ts";

const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

const stateRow = (state: { readonly [field: string]: Schema.Json }) =>
  new Map([["meta", encodeJson({ state, version: 1 })]]);

const owned = (workspaceId: string) => stateRow({ _tag: "Existing", workspaceId });

const none = new Map<string, string>();

describe("domainObjectBelongsToWorkspace", () => {
  it("matches a key only for classes that are keyed by a workspace", () => {
    for (const name of WORKSPACE_KEYED_AGGREGATES) {
      expect(domainObjectBelongsToWorkspace(`Peal.${name}Aggregate/shared`, none, "shared")).toBe(
        true,
      );
    }
    for (const view of ["WorkspacePostsView", "WorkspaceAnalyticsViewV1"]) {
      expect(domainObjectBelongsToWorkspace(`Peal.${view}/shared`, none, "shared")).toBe(true);
    }
    for (const name of ["Post", "SocialAccount", "AdAccount", "MediaAsset", "ApiKey"]) {
      const object = `Peal.${name}Aggregate/shared`;
      expect(domainObjectBelongsToWorkspace(object, owned("ws_other"), "shared")).toBe(false);
      expect(domainObjectBelongsToWorkspace(object, owned("ws_other"), "ws_other")).toBe(true);
    }
  });

  it("does not take a metric's account id, or the directory's prefix, for a workspace id", () => {
    const metric = "Peal.PostMetricSnapshotAggregate/shared:post_1";
    expect(domainObjectBelongsToWorkspace(metric, owned("ws_other"), "shared")).toBe(false);
    expect(domainObjectBelongsToWorkspace(metric, owned("ws_other"), "ws_other")).toBe(true);
    expect(domainObjectBelongsToWorkspace("Peal.DomainDirectory/node:Post:a3", none, "node")).toBe(
      false,
    );
    const campaign = "Peal.AdCampaignSnapshotAggregate/ws_1:ad_1:cmp_1";
    expect(domainObjectBelongsToWorkspace(campaign, none, "ws_1")).toBe(true);
    expect(domainObjectBelongsToWorkspace(campaign, none, "ad_1")).toBe(false);
  });

  it("uses the recorded events only when the state names no workspace", () => {
    const event = encodeJson({ event: { _tag: "PostCreated", workspaceId: "ws_1" } });
    const object = "Peal.PostAggregate/post_1";
    const forgotten = new Map([...stateRow({ _tag: "Absent" }), ["event:000000000001", event]]);
    const moved = new Map([...owned("ws_2"), ["event:000000000001", event]]);
    expect(domainObjectBelongsToWorkspace(object, forgotten, "ws_1")).toBe(true);
    expect(domainObjectBelongsToWorkspace(object, moved, "ws_1")).toBe(false);
    expect(domainObjectBelongsToWorkspace(object, moved, "ws_2")).toBe(true);
  });

  it("ignores text that a user wrote into a field", () => {
    const quoted = stateRow({ text: '"workspaceId":"ws_1"', workspaceId: "ws_2" });
    expect(domainObjectBelongsToWorkspace("Peal.PostAggregate/post_1", quoted, "ws_1")).toBe(false);
  });

  it("reads the owner from its own field, never from a record a user filled", () => {
    const parts = [{ altTextByMediaId: { workspaceId: "ws_1" }, mediaIds: [], text: "Content" }];
    const event = encodeJson({ event: { _tag: "PostUpdated", parts, workspaceId: "ws_2" } });
    const post = "Peal.PostAggregate/post_1";
    const existing = stateRow({ _tag: "Existing", parts, workspaceId: "ws_2" });
    const forgotten = new Map([...stateRow({ _tag: "Absent" }), ["event:000000000001", event]]);
    const policy = "Peal.PublishNotificationsPolicy/Post/post_1";
    const pending = new Map([["inbox:000000000001", event]]);
    for (const [object, rows] of [
      [post, existing],
      [post, forgotten],
      [policy, pending],
    ] as const) {
      expect(domainObjectBelongsToWorkspace(object, rows, "ws_1")).toBe(false);
      expect(domainObjectBelongsToWorkspace(object, rows, "ws_2")).toBe(true);
    }
  });

  it("ties a policy and a run's scan to the source they are keyed by", () => {
    const pending = new Map([
      ["inbox:1", encodeJson({ event: { _tag: "PostCancelled", workspaceId: "ws_1" } })],
    ]);
    const policy = "Peal.PublishNotificationsPolicy/Post/ws_2";
    expect(domainObjectBelongsToWorkspace(policy, pending, "ws_1")).toBe(true);
    expect(domainObjectBelongsToWorkspace(policy, pending, "ws_2")).toBe(false);
    expect(
      domainObjectBelongsToWorkspace("Peal.ErasureCleanupPolicy/Workspace/ws_1", none, "ws_1"),
    ).toBe(true);
    const run = "Peal.WorkspacePostsViewRun";
    expect(domainObjectBelongsToWorkspace(`${run}/~scan/Workspace/ws_1`, none, "ws_1")).toBe(true);
    expect(domainObjectBelongsToWorkspace(`${run}/~scan/Post/ws_1`, none, "ws_1")).toBe(false);
    expect(domainObjectBelongsToWorkspace(`${run}/~run`, none, "ws_1")).toBe(false);
  });

  it("covers every aggregate and view of the model", () => {
    const keyed = Peal.aggregates
      .filter((aggregate) => aggregate.definition.id === WorkspaceId)
      .map((aggregate) => aggregate.aggregateName)
      .toSorted();
    expect(keyed).toEqual([...WORKSPACE_KEYED_AGGREGATES]);

    const keyedSchemas = new Set<unknown>([
      WorkspaceId,
      ...Peal.aggregates.filter((aggregate) => aggregate.definition.id === WorkspaceId),
    ]);
    for (const view of Peal.views) {
      expect(keyedSchemas.has(view.definition.key)).toBe(true);
    }

    const Variant = Schema.Struct({
      properties: Schema.Record(Schema.String, Schema.Unknown),
    });
    const variantsOf = Schema.decodeUnknownSync(Schema.Struct({ anyOf: Schema.Array(Variant) }));
    for (const aggregate of Peal.aggregates) {
      const { commands, events, id, state } = aggregate.definition;
      if (id === WorkspaceId) {
        continue;
      }
      // Every event names its workspace, and so does every state that holds data.
      const recorded: readonly { readonly fields: object; readonly tag: string }[] = [
        ...events,
        ...commands.flatMap(
          (command): readonly { fields: object; tag: string }[] => command.events,
        ),
      ];
      expect(recorded.length).toBeGreaterThan(0);
      expect(recorded.filter((event) => !("workspaceId" in event.fields))).toEqual([]);
      if (aggregate.aggregateName === "AdCampaignSnapshot") {
        continue;
      }
      const [absent, ...held] = variantsOf(Schema.toJsonSchemaDocument(state).schema).anyOf;
      expect(Object.keys(absent?.properties ?? {})).toEqual(["_tag"]);
      expect(held.length).toBeGreaterThan(0);
      for (const variant of held) {
        expect(Object.keys(variant.properties)).toContain("workspaceId");
      }
    }
  });
});
