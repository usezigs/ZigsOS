// Preserve the specificity and layout of the locked Glisse rules while keeping
// DOM insertions in unrelated views from invalidating every descendant.
// Equivalent forms target the children directly. A child of a group of three
// or more is third or later from either end, or the middle child of three.
import { readFile } from "node:fs/promises";

export function narrowSelectors(css) {
  return css
    .replaceAll(".lg-dialog-actions:has(> :nth-child(3)) > *",
      ".lg-dialog-actions > :is(:nth-child(n+3), :nth-last-child(n+3), :where(:nth-child(2)):nth-last-child(2))")
    .replaceAll(":has(> .lg-scroll-edge[data-bar]) > :first-child",
      " > :first-child:is(.lg-scroll-edge[data-bar], :has(~ .lg-scroll-edge[data-bar]))");
}

export const scopedGlass = {
  name: "glisse-selectors",
  setup(build) {
    build.onLoad({ filter: /[/\\]glisse[/\\]dist[/\\]styles\.css$/ }, async ({ path }) => ({
      contents: narrowSelectors(await readFile(path, "utf8")), loader: "css",
    }));
  },
};
