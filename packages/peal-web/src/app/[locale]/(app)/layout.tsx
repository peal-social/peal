import { Option } from "effect";

import { accountFacts } from "#auth/account-facts.ts";
import { currentUserOrNone } from "#auth/session.ts";
import { TabPerson } from "#components/auth/tab-person.tsx";
import { KeptMeasurement } from "#components/measurement/kept-measurement.tsx";
import { WorkspaceAddresses } from "#components/shell/workspace-addresses.tsx";
import { measurementOf, webMeasurement } from "#measurement/settings.ts";

// Around every page of the signed-in app. Signed in, the pages name their
// person to the tab (`TabPerson`), whose answer to the other tabs' news
// depends on it. A workspace's addresses name its id until the server
// answers which workspace a slug names, so the addresses' context holds
// none (`useWorkspaceHref` writes the id). The web app's measurement
// wraps the pages of someone signed in where its own settings measure
// them (`measurementOf`: never for staff acting as someone), from the
// choice the server keeps for the person (`GET /api/me`), which
// `KeptMeasurement` changes (`PUT /api/me/measurement`).
//
// A signed-in person reads the app in the language their account keeps,
// whatever the address or the browser's cookie says: a page opened in
// another is sent to the same page in theirs, its query kept, before
// anything of it renders. The layouts below do it (`toAccountLanguage`),
// as only they know the page from their route's params.
const AppLayout = async ({ children }: LayoutProps<"/[locale]">) => {
  const me = await currentUserOrNone();

  const measured = Option.isNone(me)
    ? null
    : measurementOf(await webMeasurement(), {
        choice: Option.getOrNull(
          Option.flatMap(await accountFacts(), (facts) =>
            Option.fromNullOr(facts.measurement)
          )
        ),
        impersonatedBy: me.value.impersonatedBy,
        userId: me.value.user.id,
      });

  return (
    <WorkspaceAddresses workspaces={[]}>
      {Option.isSome(me) ? <TabPerson userId={me.value.user.id} /> : null}
      {Option.isSome(me) && measured !== null ? (
        <KeptMeasurement settings={measured} userId={me.value.user.id}>
          {children}
        </KeptMeasurement>
      ) : (
        children
      )}
    </WorkspaceAddresses>
  );
};

export default AppLayout;
