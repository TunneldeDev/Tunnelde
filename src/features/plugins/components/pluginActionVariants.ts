export function pluginActionVariants({
  installAvailable,
  toggleAvailable = false,
  enabled = true,
}: {
  installAvailable: boolean;
  toggleAvailable?: boolean;
  enabled?: boolean;
}) {
  return {
    install: installAvailable ? ("primary" as const) : ("secondary" as const),
    toggle:
      toggleAvailable && !installAvailable && !enabled
        ? ("primary" as const)
        : ("secondary" as const),
  };
}
