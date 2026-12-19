/** Optional top-level manifest metadata. Configuration IDs and enum values are literal keys. */
export interface PluginLocalization {
  version: 1;
  locales: Record<
    string,
    {
      configuration: {
        groups?: Record<string, { title: string }>;
        fields?: Record<
          string,
          {
            title?: string;
            description?: string;
            enumLabels?: Record<string, string>;
          }
        >;
      };
    }
  >;
}
