import {
  createAdAccountAdspixels,
  createAdsPixelEvents,
  createLeadgenFormTestLeads,
  createPageLeadgenForms,
  deleteLead,
  getAdsPixel,
  getLeadgenForm,
  listAdAccountAdspixels,
  listAdLeads,
  listAdsPixelDaChecks,
  listAdsPixelStats,
  listLeadgenFormLeads,
  listPageLeadgenForms,
  updateAdsPixel,
  updateLeadgenForm,
} from "@distilled.cloud/meta-business/meta-business";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { AdLeadField, AdLeadFormQuestion } from "peal-contract/AdsSchemasC2";
import { NetworkRefused } from "peal-domain-ads/Placement/NetworkErrors";
import type { HashedConversionEvent } from "../../Ads/AudienceHashing.ts";
import type {
  ManagedLead,
  ManagedLeadForm,
  ManagedTrackingTag,
  ManagedTrackingTagDiagnostic,
  ManagedTrackingTagStat,
  ManagementReads,
  ManagementWrites,
  NetworkManagementAdapter,
} from "../../Ads/ManagementTypes.ts";
import type { Reach } from "../../Ads/NetworkAdapter.ts";
import { decoded, type Failed, IdText, Made, nextCursor, Paging } from "../Meta/Graph.ts";
import type { MetaRunner } from "./MetaAdsManagement.ts";

const idOf = (value: string | number): string => String(value);

const actOf = (reach: Reach): string => `act_${reach.networkAccountId.split(":")[1] ?? ""}`;

const parseUtc = (raw: string | undefined): DateTime.Utc | null => {
  if (raw === undefined || raw === "") return null;
  const parsed = DateTime.make(raw);
  return Option.isSome(parsed) ? parsed.value : null;
};

const LeadQuestionRaw = Schema.Struct({
  key: Schema.optional(Schema.String),
  type: Schema.optional(Schema.String),
  label: Schema.optional(Schema.String),
});

const LeadFormDetail = Schema.Struct({
  id: IdText,
  name: Schema.optional(Schema.String),
  status: Schema.optional(Schema.String),
  locale: Schema.optional(Schema.String),
  privacy_policy_url: Schema.optional(Schema.String),
  leads_count: Schema.optional(Schema.Finite),
  questions: LeadQuestionRaw.pipe(Schema.Array, Schema.optional),
  created_time: Schema.optional(Schema.String),
});
const LeadFormPage = Schema.Struct({ data: Schema.Array(LeadFormDetail), paging: Paging });

const LeadFieldRaw = Schema.Struct({
  name: Schema.optional(Schema.String),
  values: Schema.String.pipe(Schema.Array, Schema.optional),
});

const LeadDetail = Schema.Struct({
  id: IdText,
  form_id: Schema.optional(IdText),
  ad_id: Schema.optional(IdText),
  campaign_id: Schema.optional(IdText),
  is_organic: Schema.optional(Schema.Boolean),
  field_data: LeadFieldRaw.pipe(Schema.Array, Schema.optional),
  created_time: Schema.optional(Schema.String),
});
const LeadPage = Schema.Struct({ data: Schema.Array(LeadDetail), paging: Paging });

const PixelDetail = Schema.Struct({
  id: IdText,
  name: Schema.optional(Schema.String),
  code: Schema.optional(Schema.String),
  is_unavailable: Schema.optional(Schema.Boolean),
  enable_automatic_matching: Schema.optional(Schema.Boolean),
  last_fired_time: Schema.optional(Schema.String),
  creation_time: Schema.optional(Schema.String),
});
const PixelPage = Schema.Struct({ data: Schema.Array(PixelDetail) });

const DaCheckDetail = Schema.Struct({
  key: Schema.optional(Schema.String),
  title: Schema.optional(Schema.String),
  result: Schema.optional(Schema.String),
  description: Schema.optional(Schema.String),
});
const DaCheckPage = Schema.Struct({ data: Schema.Array(DaCheckDetail) });

const PixelStatDetail = Schema.Struct({
  event: Schema.optional(Schema.String),
  count: Schema.optional(Schema.Finite),
  value: Schema.optional(Schema.String),
});
const PixelStatPage = Schema.Struct({ data: Schema.Array(PixelStatDetail) });

const EventsReply = Schema.Struct({
  events_received: Schema.optional(Schema.Finite),
});

const validQuestionTypes = new Set<AdLeadFormQuestion["type"]>([
  "EMAIL",
  "FULL_NAME",
  "FIRST_NAME",
  "LAST_NAME",
  "PHONE",
  "CITY",
  "COUNTRY",
  "COMPANY_NAME",
  "JOB_TITLE",
  "CUSTOM",
]);

const mapLeadForm = (row: typeof LeadFormDetail.Type, pageId?: string): ManagedLeadForm => ({
  id: idOf(row.id),
  pageId: pageId ?? null,
  name: row.name ?? idOf(row.id),
  status: row.status ?? null,
  locale: row.locale ?? null,
  privacyPolicyUrl: row.privacy_policy_url ?? null,
  leadsCount: row.leads_count === undefined ? null : Math.round(row.leads_count),
  questions: (row.questions ?? []).map((q, idx): AdLeadFormQuestion => {
    const rawType = (q.type ?? "CUSTOM").toUpperCase() as AdLeadFormQuestion["type"];
    return {
      key: q.key ?? `q_${idx}`,
      type: validQuestionTypes.has(rawType) ? rawType : "CUSTOM",
      ...(q.label === undefined ? {} : { label: q.label }),
    };
  }),
  createdAt: parseUtc(row.created_time),
});

const mapLead = (
  row: typeof LeadDetail.Type,
  fallbackFormId: string,
  isTest = false,
): ManagedLead => ({
  id: idOf(row.id),
  formId: row.form_id === undefined ? fallbackFormId : idOf(row.form_id),
  adId: row.ad_id === undefined ? null : idOf(row.ad_id),
  campaignId: row.campaign_id === undefined ? null : idOf(row.campaign_id),
  isTest,
  fields: (row.field_data ?? []).map((f): AdLeadField => ({
    name: f.name ?? "field",
    values: f.values === undefined ? [] : [...f.values],
  })),
  createdAt: parseUtc(row.created_time),
});

const mapPixel = (row: typeof PixelDetail.Type): ManagedTrackingTag => ({
  id: idOf(row.id),
  name: row.name ?? idOf(row.id),
  platform: "meta",
  status: row.is_unavailable === true ? "unavailable" : "active",
  snippet: row.code ?? null,
  automaticMatchingEnabled: row.enable_automatic_matching ?? null,
  lastFiredAt: parseUtc(row.last_fired_time),
  createdAt: parseUtc(row.creation_time),
});

const toMetaActionSource = (source: string): string => {
  switch (source) {
    case "app":
      return "app";
    case "email":
      return "email";
    case "phoneCall":
      return "phone_call";
    case "chat":
      return "chat";
    case "physicalStore":
      return "physical_store";
    case "other":
      return "other";
    default:
      return "website";
  }
};

const toMetaConversionPayload = (event: HashedConversionEvent): Record<string, unknown> => ({
  event_id: event.eventId,
  event_name: event.eventName,
  event_time: Math.floor(DateTime.toEpochMillis(event.eventTime) / 1000),
  action_source: toMetaActionSource(event.actionSource),
  ...(event.eventSourceUrl === null ? {} : { event_source_url: event.eventSourceUrl }),
  user_data: {
    ...(event.userData.emailHash === null ? {} : { em: [event.userData.emailHash] }),
    ...(event.userData.phoneHash === null ? {} : { ph: [event.userData.phoneHash] }),
    ...(event.userData.firstNameHash === null ? {} : { fn: [event.userData.firstNameHash] }),
    ...(event.userData.lastNameHash === null ? {} : { ln: [event.userData.lastNameHash] }),
    ...(event.userData.cityHash === null ? {} : { ct: [event.userData.cityHash] }),
    ...(event.userData.stateHash === null ? {} : { st: [event.userData.stateHash] }),
    ...(event.userData.countryHash === null ? {} : { country: [event.userData.countryHash] }),
    ...(event.userData.postalCodeHash === null ? {} : { zp: [event.userData.postalCodeHash] }),
    ...(event.userData.externalIdHash === null
      ? {}
      : { external_id: [event.userData.externalIdHash] }),
    ...(event.userData.clientIpAddress === null
      ? {}
      : { client_ip_address: event.userData.clientIpAddress }),
    ...(event.userData.clientUserAgent === null
      ? {}
      : { client_user_agent: event.userData.clientUserAgent }),
    ...(event.userData.clickId === null ? {} : { fbc: event.userData.clickId }),
    ...(event.userData.browserId === null ? {} : { fbp: event.userData.browserId }),
  },
  ...(event.value !== null ||
  event.currency !== null ||
  event.orderId !== null ||
  event.customData !== null
    ? {
        custom_data: {
          ...event.customData,
          ...(event.value === null ? {} : { value: event.value }),
          ...(event.currency === null ? {} : { currency: event.currency }),
          ...(event.orderId === null ? {} : { order_id: event.orderId }),
        },
      }
    : {}),
});

const formFields = [
  "id",
  "name",
  "status",
  "locale",
  "privacy_policy_url",
  "leads_count",
  "questions",
  "created_time",
];

const pixelFields = [
  "id",
  "name",
  "code",
  "is_unavailable",
  "enable_automatic_matching",
  "last_fired_time",
  "creation_time",
];

/**
 * Meta Marketing API Phase C2 handlers: Leadgen Forms, Leads, Pixels / Tracking Tags,
 * Pixel Diagnostics & Stats, and Conversions API (`createAdsPixelEvents`).
 */
export const makeMetaAdsLeadsAndPixels = (
  on: MetaRunner,
  readFailure: (error: Failed) => ManagementReads,
  writeFailure: (error: Failed) => ManagementWrites,
): Pick<
  NetworkManagementAdapter,
  | "listLeadForms"
  | "getLeadForm"
  | "createLeadForm"
  | "deleteLeadForm"
  | "listLeads"
  | "createTestLead"
  | "deleteLead"
  | "listTrackingTags"
  | "createTrackingTag"
  | "updateTrackingTag"
  | "getTrackingTagDiagnostics"
  | "getTrackingTagStats"
  | "sendConversionEvents"
> => ({
  listLeadForms: (reach) => {
    if (reach.pageId === undefined) {
      return Effect.fail(NetworkRefused.make({ kind: "other", code: "pageIdRequired" }));
    }
    const pageId = reach.pageId;
    return on(
      reach.token,
      listPageLeadgenForms({
        page_id: pageId,
        fields: formFields,
        limit: reach.limit ?? 50,
        ...(reach.cursor === undefined ? {} : { after: reach.cursor }),
      }),
    ).pipe(
      Effect.flatMap(decoded(LeadFormPage)),
      Effect.mapBoth({
        onFailure: readFailure,
        onSuccess: (page) => ({
          items: page.data.map((row) => mapLeadForm(row, pageId)),
          nextCursor: nextCursor(page.paging),
        }),
      }),
    );
  },

  getLeadForm: (reach) =>
    on(
      reach.token,
      getLeadgenForm({
        leadgen_form_id: reach.formId,
        fields: formFields,
      }),
    ).pipe(
      Effect.flatMap(decoded(LeadFormDetail)),
      Effect.mapBoth({ onFailure: readFailure, onSuccess: (row) => mapLeadForm(row) }),
    ),

  createLeadForm: (reach) =>
    on(
      reach.token,
      createPageLeadgenForms({
        page_id: reach.pageId,
        name: reach.name,
        ...(reach.locale === undefined ? {} : { locale: reach.locale }),
        privacy_policy: { url: reach.privacyPolicyUrl },
        ...(reach.followUpActionUrl === undefined
          ? {}
          : { follow_up_action_url: reach.followUpActionUrl }),
        questions: reach.questions.map((q) => ({
          key: q.key,
          type: q.type,
          ...(q.label === undefined ? {} : { label: q.label }),
        })),
      }),
    ).pipe(
      Effect.flatMap(decoded(Made)),
      Effect.mapBoth({
        onFailure: writeFailure,
        onSuccess: (made): ManagedLeadForm => ({
          id: idOf(made.id),
          pageId: reach.pageId,
          name: reach.name,
          status: "ACTIVE",
          locale: reach.locale ?? null,
          privacyPolicyUrl: reach.privacyPolicyUrl,
          leadsCount: 0,
          questions: [...reach.questions],
          createdAt: null,
        }),
      }),
    ),

  deleteLeadForm: (reach) =>
    on(
      reach.token,
      updateLeadgenForm({
        leadgen_form_id: reach.formId,
        status: "ARCHIVED",
      }),
    ).pipe(Effect.asVoid, Effect.mapError(writeFailure)),

  listLeads: (reach) => {
    const call =
      reach.formId !== undefined
        ? on(
            reach.token,
            listLeadgenFormLeads({
              leadgen_form_id: reach.formId,
              limit: reach.limit ?? 50,
              ...(reach.cursor === undefined ? {} : { after: reach.cursor }),
            }),
          )
        : reach.adId !== undefined
          ? on(
              reach.token,
              listAdLeads({
                ad_id: reach.adId,
                limit: reach.limit ?? 50,
                ...(reach.cursor === undefined ? {} : { after: reach.cursor }),
              }),
            )
          : null;
    if (call === null) {
      return Effect.fail(NetworkRefused.make({ kind: "other", code: "formOrAdIdRequired" }));
    }
    return call.pipe(
      Effect.flatMap(decoded(LeadPage)),
      Effect.mapBoth({
        onFailure: readFailure,
        onSuccess: (page) => ({
          items: page.data.map((row) => mapLead(row, reach.formId ?? "unknown")),
          nextCursor: nextCursor(page.paging),
        }),
      }),
    );
  },

  createTestLead: (reach) =>
    on(
      reach.token,
      createLeadgenFormTestLeads({
        leadgen_form_id: reach.formId,
        ...(reach.fields === undefined
          ? {}
          : {
              field_data: reach.fields.map((f) => ({
                name: f.name,
                values: [...f.values],
              })),
            }),
      }),
    ).pipe(
      Effect.flatMap(decoded(Made)),
      Effect.mapBoth({
        onFailure: writeFailure,
        onSuccess: (made): ManagedLead => ({
          id: idOf(made.id),
          formId: reach.formId,
          adId: null,
          campaignId: null,
          isTest: true,
          fields: reach.fields === undefined ? [] : [...reach.fields],
          createdAt: null,
        }),
      }),
    ),

  deleteLead: (reach) =>
    on(reach.token, deleteLead({ lead_id: reach.leadId })).pipe(
      Effect.asVoid,
      Effect.mapError(writeFailure),
    ),

  listTrackingTags: (reach) =>
    on(
      reach.token,
      listAdAccountAdspixels({
        ad_account_id: actOf(reach),
        fields: pixelFields,
        limit: 100,
      }),
    ).pipe(
      Effect.flatMap(decoded(PixelPage)),
      Effect.mapBoth({ onFailure: readFailure, onSuccess: (page) => page.data.map(mapPixel) }),
    ),

  createTrackingTag: (reach) =>
    on(
      reach.token,
      createAdAccountAdspixels({
        ad_account_id: actOf(reach),
        name: reach.name,
      }),
    ).pipe(
      Effect.flatMap(decoded(Made)),
      Effect.mapBoth({
        onFailure: writeFailure,
        onSuccess: (made): ManagedTrackingTag => ({
          id: idOf(made.id),
          name: reach.name,
          platform: "meta",
          status: "active",
          snippet: null,
          automaticMatchingEnabled: null,
          lastFiredAt: null,
          createdAt: null,
        }),
      }),
    ),

  updateTrackingTag: (reach) =>
    on(
      reach.token,
      updateAdsPixel({
        ads_pixel_id: reach.tagId,
        ...(reach.name === undefined ? {} : { name: reach.name }),
        ...(reach.automaticMatchingEnabled === undefined
          ? {}
          : { enable_automatic_matching: reach.automaticMatchingEnabled }),
      }),
    ).pipe(
      Effect.flatMap(() =>
        on(reach.token, getAdsPixel({ ads_pixel_id: reach.tagId, fields: pixelFields })),
      ),
      Effect.flatMap(decoded(PixelDetail)),
      Effect.mapBoth({ onFailure: writeFailure, onSuccess: mapPixel }),
    ),

  getTrackingTagDiagnostics: (reach) =>
    on(
      reach.token,
      listAdsPixelDaChecks({
        ads_pixel_id: reach.tagId,
        fields: ["key", "title", "result", "description"],
      }),
    ).pipe(
      Effect.flatMap(decoded(DaCheckPage)),
      Effect.mapBoth({
        onFailure: readFailure,
        onSuccess: (page) =>
          page.data.map((row): ManagedTrackingTagDiagnostic => ({
            key: row.key ?? "check",
            title: row.title ?? "Diagnostic",
            result: row.result ?? "unknown",
            description: row.description ?? null,
          })),
      }),
    ),

  getTrackingTagStats: (reach) =>
    on(
      reach.token,
      listAdsPixelStats({
        ads_pixel_id: reach.tagId,
        aggregation: "event",
      }),
    ).pipe(
      Effect.flatMap(decoded(PixelStatPage)),
      Effect.mapBoth({
        onFailure: readFailure,
        onSuccess: (page) =>
          page.data.map((row): ManagedTrackingTagStat => ({
            event: row.event ?? row.value ?? "Event",
            count: row.count === undefined ? 0 : Math.round(row.count),
            period: null,
          })),
      }),
    ),

  sendConversionEvents: (reach) =>
    on(
      reach.token,
      createAdsPixelEvents({
        ads_pixel_id: reach.tagId,
        data: reach.events.map((e) => JSON.stringify(toMetaConversionPayload(e))),
        ...(reach.testEventCode === undefined ? {} : { test_event_code: reach.testEventCode }),
      }),
    ).pipe(
      Effect.flatMap(decoded(EventsReply)),
      Effect.mapBoth({
        onFailure: writeFailure,
        onSuccess: (reply) => ({
          receivedCount: reply.events_received ?? reach.events.length,
        }),
      }),
    ),
});
