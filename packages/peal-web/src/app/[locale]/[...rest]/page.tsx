import { notFound } from "next/navigation";

import { NotAvailableYet } from "#components/not-available-yet.tsx";
import { isParkedRootPage } from "#shell/parked-pages.ts";

// Any other path inside a locale renders the localised not-found page,
// but a page not ported yet outside a workspace (`parkedRootPages`,
// parked.ts: the staff console, connect and review links, the contract
// functions), which says it is not available yet.
const CatchAllPage = async ({ params }: PageProps<"/[locale]/[...rest]">) => {
  const { rest } = await params;

  if (!isParkedRootPage(rest)) {
    notFound();
  }

  return <NotAvailableYet />;
};

export default CatchAllPage;
