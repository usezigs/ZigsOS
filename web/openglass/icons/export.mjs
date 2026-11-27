import { mkdir, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { ICON_NAMES, iconSpec, pathAttributes, SVG_NS, svgAttributes, VIEW_BOX } from "./model.js";

export function standaloneIcon(name, size = 24) {
  const spec = iconSpec(name, size);
  const paths = spec.paths.filter(path => path.part !== "stamp-cover").map(path => {
    const attrs = svgAttributes(pathAttributes(path, size)).map(([key, value]) => {
      return `${key}="${value}"`;
    });
    return `  <path ${attrs.join(" ")}/>`;
  });
  return `<svg xmlns="${SVG_NS}" viewBox="${VIEW_BOX}" width="${size}" height="${size}" fill="none">\n` +
    paths.join("\n") + "\n</svg>\n";
}

async function exportIcons() {
  const destination = new URL("./svg/", import.meta.url);
  await mkdir(destination, { recursive: true });
  await Promise.all(ICON_NAMES.map(name => {
    return writeFile(new URL(`${name}.svg`, destination), standaloneIcon(name));
  }));
  console.log(`Exported ${ICON_NAMES.length} Zigs SVGs`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await exportIcons();
