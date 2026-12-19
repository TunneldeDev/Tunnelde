import { panelPresentation } from "./workspace/panelPresentation";

/** Compatibility name; tasks use the same presentation store as every other panel. */
export const useBackgroundTaskPanel = panelPresentation("tasks");
