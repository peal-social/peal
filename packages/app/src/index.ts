export { App, AppMessage } from "./App.ts";
export {
  APP_CACHE_VERSION,
  clearPersistedSessionScope,
  clearUserPersistence,
  clearWorkspacePersistence,
  DEFAULT_WORKSPACE_STORAGE_KEY,
  makeAppPersistenceLayer,
  ONBOARDING_STORAGE_KEY,
  persistencePrefixFor,
  readDefaultWorkspaceSlug,
  readOnboardingRole,
  readPersistedSessionScope,
  readThemePreference,
  readWorkspaceLocalMeta,
  saveDefaultWorkspaceSlug,
  saveOnboardingRole,
  savePersistedSessionScope,
  saveThemePreference,
  saveWorkspaceLocalMeta,
  syncDocumentThemeClass,
  THEME_STORAGE_KEY,
} from "./persistence/AppPersistence.ts";
export { pealDomainUi } from "./persistence/DomainClients.ts";
export { AppRoute } from "./routes.ts";
export {
  makeDemoWorkspaceSnapshot,
  makeEmptyWorkspaceSnapshot,
  makeInitialWorkspaceSnapshot,
  WorkspaceSnapshot,
  WorkspaceSnapshotQuery,
} from "./state/WorkspaceData.ts";
export {
  captureAppEvent,
  captureAppPageview,
  currentPostHogSessionHeader,
  groupAppWorkspace,
  identifyAppUser,
  initPostHog,
  pendingPostHogQueueLength,
  resetPostHogOnSignOut,
} from "./telemetry/PostHogClient.ts";
