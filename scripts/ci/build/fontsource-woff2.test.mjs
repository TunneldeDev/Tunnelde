import test from "node:test";
import assert from "node:assert/strict";
import { removeFontsourceWoffFallback } from "./fontsource-woff2.mjs";

const source = `@font-face { src: url(./files/face.woff2) format('woff2'), url('./files/face.woff') format('woff'); }`;
const fontId = "D:/repo/node_modules/@fontsource/fira-code/latin-400.css";

test("keeps the WOFF2 source while removing the legacy @fontsource fallback", () => {
  assert.equal(
    removeFontsourceWoffFallback(source, fontId),
    `@font-face { src: url(./files/face.woff2) format('woff2'); }`,
  );
});

test("does not rewrite unrelated CSS or non-fontsource files", () => {
  assert.equal(removeFontsourceWoffFallback(source, "D:/repo/src/theme.css"), source);
  assert.equal(
    removeFontsourceWoffFallback(source, "D:/repo/node_modules/other/latin-400.css"),
    source,
  );
  assert.equal(
    removeFontsourceWoffFallback(source, `${fontId}?direct`),
    `@font-face { src: url(./files/face.woff2) format('woff2'); }`,
  );
});

test("does not change a fontsource declaration without a WOFF fallback", () => {
  const woff2Only = `@font-face { src: url(./files/face.woff2) format('woff2'); }`;
  assert.equal(removeFontsourceWoffFallback(woff2Only, fontId), woff2Only);
});
