export function fontsourceWoff2Plugin(): {
  name: string;
  enforce: "pre";
  transform(
    source: string,
    id: string,
  ): undefined | { code: string; map: null };
};

export function removeFontsourceWoffFallback(source: string, id: string): string;
