import { Effect, Option, Schema } from "effect";
import { hasLocale } from "next-intl";
import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { Disclosure } from "peal-domain-legal/Request/Disclosure";
import { RequestId } from "peal-domain-legal/Request/Request.id";
import { RequestRow } from "peal-domain-legal/Request/RequestIndex";
import { retention } from "peal-domain-legal/Retention";
import { Alert, AlertDescription, AlertTitle } from "peal-ui/components/alert";
import { buttonVariants } from "peal-ui/components/button";

import { staffQuery } from "#api/staff.ts";
import type { StaffFailure } from "#api/staff.ts";
import { DisclosureTable } from "#components/staff/disclosure-table.tsx";
import { LegalAnswerView } from "#components/staff/legal-answer-view.tsx";
import { LegalRequestForm } from "#components/staff/legal-request-form.tsx";
import { Section } from "#components/staff/section.tsx";
import { Link } from "#i18n/navigation.ts";
import { routing } from "#i18n/routing.ts";
import { staffErrorKeyOfTag } from "#staff/errors.ts";
import { afterOf, nextPageHref } from "#staff/paging.ts";
import { consoleVisitor, staffRead } from "#staff/server.ts";

const RequestsPage = Schema.Struct({
  cursor: Schema.NullOr(Schema.String),
  entries: Schema.Array(RequestRow),
});

const decodeRequestId = Schema.decodeUnknownOption(RequestId);

const pathname = "/admin/legal";

// Legal requests, for staff who hold the legal role (`admin,legal`): the
// legal model answers anyone else `NotOfficer`, and this page the
// not-found page. It says, before anything is entered, that each answer is
// recorded under the staff member's name, as staff must be told of what
// records their work (Code du travail, art. L1222-4): keep that notice.
// A request is recorded first (`AnswerRequest`, from the form); then the
// page, at `?answer=<id>`, reads what it covers (`Answer`), for the
// officer who answered it, for a short while.
const LegalPage = async ({
  params,
  searchParams,
}: PageProps<"/[locale]/admin/legal">) => {
  const { locale } = await params;

  if (!hasLocale(routing.locales, locale)) {
    notFound();
  }

  const visitor = await consoleVisitor();

  if (visitor._tag !== "staff" || !visitor.legal) {
    notFound();
  }

  const search = await searchParams;
  const after = afterOf(search["after"]);
  const answerId = decodeRequestId(search["answer"]).pipe(Option.getOrNull);

  const { answer, past } = await staffRead((target) =>
    Effect.all({
      answer:
        answerId === null
          ? Effect.succeed(null)
          : staffQuery(target, {
              input: { requestId: answerId },
              model: "legal",
              name: "Answer",
              success: Disclosure,
            }).pipe(
              Effect.map((disclosure) => ({
                _tag: "Read" as const,
                disclosure,
              })),
              // An answer past its time, or not the caller's, is said so;
              // anything else is the page's failure.
              Effect.catchIf(
                (failure: StaffFailure) =>
                  failure._tag === "StaffRefused" &&
                  (failure.tag === "AnswerClosed" ||
                    failure.tag === "RequestNotFound"),
                (failure) =>
                  Effect.succeed({
                    _tag: "Closed" as const,
                    tag:
                      failure._tag === "StaffRefused" ? failure.tag : "Unknown",
                  })
              )
            ),
      past: staffQuery(target, {
        after,
        input: {},
        model: "legal",
        name: "Requests",
        success: RequestsPage,
        take: 25,
      }),
    })
  );

  const t = await getTranslations("Staff.legal");
  const errors = await getTranslations("Staff.errors");

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h1 className="text-3xl font-semibold tracking-tight">{t("title")}</h1>
        <p className="text-muted-foreground">{t("description")}</p>
      </div>
      <Alert>
        <AlertTitle>{t("recordedTitle")}</AlertTitle>
        <AlertDescription>
          {t("recorded", { years: retention.requests.years })}
        </AlertDescription>
      </Alert>
      {answer === null ? null : (
        <Section title={t("answer.title")}>
          {answer._tag === "Read" ? (
            <div className="flex flex-col gap-4">
              <LegalAnswerView answer={answer.disclosure} />
              <div>
                <Link
                  href={pathname}
                  className={buttonVariants({ variant: "outline" })}
                >
                  {t("form.clear")}
                </Link>
              </div>
            </div>
          ) : (
            <p className="text-muted-foreground text-sm">
              {answer.tag === "AnswerClosed"
                ? t("answer.closed")
                : errors(staffErrorKeyOfTag(answer.tag))}
            </p>
          )}
        </Section>
      )}
      <Section title={t("form.title")}>
        <LegalRequestForm />
      </Section>
      <Section title={t("past.title")} description={t("past.description")}>
        <div className="flex flex-col gap-6">
          <DisclosureTable rows={past.entries} />
          {past.cursor === null ? null : (
            <div>
              <Link
                href={nextPageHref(pathname, past.cursor)}
                className={buttonVariants({ variant: "outline" })}
              >
                {t("past.next")}
              </Link>
            </div>
          )}
        </div>
      </Section>
    </div>
  );
};

export default LegalPage;
