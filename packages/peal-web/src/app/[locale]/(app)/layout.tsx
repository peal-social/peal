import { Option } from "effect";

import { currentUserOrNone } from "#auth/session.ts";
import { TabPerson } from "#components/auth/tab-person.tsx";
import { WorkspaceAddresses } from "#components/shell/workspace-addresses.tsx";

// Around every page of the signed-in app. Signed in, the pages name their
// person to the tab (`TabPerson`), whose answer to the other tabs' news
// depends on it. A workspace's addresses name its id until the server
// answers which workspace a slug names, so the addresses' context holds
// none (`useWorkspaceHref` writes the id). The web app's measurement comes
// back with product analytics (parked.ts).
//
// A signed-in person reads the app in the language their account keeps,
// whatever the address or the browser's cookie says: a page opened in
// another is sent to the same page in theirs, its query kept, before
// anything of it renders. The layouts below do it (`toAccountLanguage`),
// as only they know the page from their route's params.
const AppLayout = async ({ children }: LayoutProps<"/[locale]">) => {
  const me = await currentUserOrNone();

  return (
    <WorkspaceAddresses workspaces={[]}>
      {Option.isSome(me) ? <TabPerson userId={me.value.user.id} /> : null}
      {children}
    </WorkspaceAddresses>
  );
};

export default AppLayout;
