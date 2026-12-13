// A purely local material sample. The live host never passes account or order data here.
let finish = "Graphite";

function part(tag, name, text = "") {
  const node = document.createElement(tag);
  node.className = name;
  node.textContent = text;
  return node;
}

export function spendCardExample() {
  const sample = part("div", "spend-sample");
  const face = part("div", "spend-face");
  face.setAttribute("role", "img");
  face.setAttribute("aria-label", "Example Zigs prepaid card. For illustration only.");
  face.append(part("span", "spend-wordmark", "Zigs"), part("span", "spend-chip"),
    part("span", "spend-example", "Example"), part("span", "spend-engraving"));
  const finishes = part("div", "spend-finishes");
  finishes.setAttribute("role", "group");
  finishes.setAttribute("aria-label", "Example card finish");
  for (const name of ["Graphite", "Cobalt", "Copper"]) {
    const label = part("label", "spend-finish");
    const input = part("input", "spend-swatch");
    input.type = "radio";
    input.name = "example-card-finish";
    input.value = name;
    input.checked = name === finish;
    input.addEventListener("change", () => { finish = name; });
    input.setAttribute("aria-label", name);
    label.title = name;
    label.append(input);
    finishes.append(label);
  }
  sample.append(face, finishes);
  return sample;
}
