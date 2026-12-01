import { Option, Schema } from "effect";
import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { PlatformSchema } from "peal-contract/platform";
import { SocialPlatform } from "peal-domain-social-accounts/Platform";

import { AuthCard } from "#components/auth/auth-card.tsx";
import { CompleteConnection } from "#components/channels/complete-connection.tsx";
import { ConnectCallbackView } from "#components/connect-link/connect-callback.tsx";

const decodePlatform = Schema.decodeUnknownOption(PlatformSchema);

const isSocial = Schema.is(SocialPlatform);

// What a platform adds to the address: the state, and a code or an error,
// with the server that sent it back where it names itself (`iss`, Bluesky's).
const decodeCallback = Schema.decodeUnknownOption(
  Schema.Struct({
    code: Schema.optionalKey(Schema.String),
    error: Schema.optionalKey(Schema.String),
    iss: Schema.optionalKey(Schema.String),
    state: Schema.String,
  })
);

// Where a platform sends the browser back after a member signs in there,
// with the state, and a code or an error, in the address: the redirect URI
// Peal registers is this page, for every workspace
// (`<PUBLIC_URL>/connect/<platform>/callback`, the server's `callbackPath`).
// The tab remembers which workspace it started in; the server checks the
// attempt is this member's.
const ConnectCallbackPage = async ({
  params,
  searchParams,
}: PageProps<"/[locale]/connect/[platform]/callback">) => {
  const { platform } = await params;
  const known = decodePlatform(platform);

  if (Option.isNone(known)) {
    notFound();
  }

  const callback = decodeCallback(await searchParams).pipe(
    Option.map(({ code, error, iss, state }) => ({
      code: code ?? null,
      error: error ?? null,
      iss: iss ?? null,
      state,
    }))
  );

  const t = await getTranslations("ConnectCallbackPage");

  return (
    <AuthCard title={t("title")} description={t("description")}>
      {isSocial(known.value) ? (
        // A tab that came through a connect link finishes the link's sign-in.
        <ConnectCallbackView
          callback={Option.getOrNull(callback)}
          platform={known.value}
          member={
            <CompleteConnection
              platform={known.value}
              callback={Option.getOrNull(callback)}
            />
          }
        />
      ) : (
        <CompleteConnection
          platform={known.value}
          callback={Option.getOrNull(callback)}
        />
      )}
    </AuthCard>
  );
};

export default ConnectCallbackPage;
