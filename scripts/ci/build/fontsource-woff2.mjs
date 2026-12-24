const FONT_SOURCE_PATH = /[\\/]node_modules[\\/]@fontsource[\\/]/;
const WOFF_FALLBACK = /,\s*url\((['"]?)\.\/files\/[^'")]+\.woff\1\)\s*format\(\s*['"]?woff['"]?\s*\)/g;

/**
 * The supported Tauri webviews all support WOFF2. Remove only the legacy
 * @fontsource WOFF fallback so the installer does not carry two copies of
 * every bundled face. Other CSS and the WOFF2 source stay unchanged.
 */
export function removeFontsourceWoffFallback(source, id) {
  if (!FONT_SOURCE_PATH.test(id) || !id.split(/[?]/, 1)[0].endsWith(".css")) return source;
  return source.replace(WOFF_FALLBACK, "");
}

export function fontsourceWoff2Plugin() {
  return {
    name: "tunnelde-fontsource-woff2",
    enforce: "pre",
    transform(source, id) {
      const transformed = removeFontsourceWoffFallback(source, id);
      return transformed === source ? undefined : { code: transformed, map: null };
    },
  };
}
