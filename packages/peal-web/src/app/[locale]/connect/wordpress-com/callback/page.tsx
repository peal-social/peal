import { Option, Schema } from "effect";
import { getTranslations } from "next-intl/server";

import { AuthCard } from "#components/auth/auth-card.tsx";
import { CompleteConnection } from "#components/channels/complete-connection.tsx";

// What WordPress.com adds to the address: the state, and a code or an error.
const decodeCallback = Schema.decodeUnknownOption(
  Schema.Struct({
    code: Schema.optionalKey(Schema.String),
    error: Schema.optionalKey(Schema.String),
    state: Schema.String,
  })
);

// Where WordPress.com sends the browser back after a member signs in
// there: the redirect URI Peal registers for it is this page
// (`<PUBLIC_URL>/connect/wordpress-com/callback`, the server's
// `callbackPath`), as the platform's name is not an address's word. The
// server finishes it as any other platform's sign-in.
const WordPressComCallbackPage = async ({
  searchParams,
}: PageProps<"/[locale]/connect/wordpress-com/callback">) => {
  const callback = decodeCallback(await searchParams).pipe(
    Option.map(({ code, error, state }) => ({
      code: code ?? null,
      error: error ?? null,
      state,
    }))
  );

  const t = await getTranslations("ConnectCallbackPage");

  return (
    <AuthCard title={t("title")} description={t("description")}>
      <CompleteConnection
        platform="wordpressCom"
        callback={Option.getOrNull(callback)}
      />
    </AuthCard>
  );
};

export default WordPressComCallbackPage;
