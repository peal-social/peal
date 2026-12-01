import { notFound } from "next/navigation";

// Any other address of the console is not found: every page it names is
// served (the workspaces' search opens one by its id or slug,
// `/admin/workspaces`).
const NotFoundPage = () => {
  notFound();
};

export default NotFoundPage;
