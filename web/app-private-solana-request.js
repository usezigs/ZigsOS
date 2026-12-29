import { el } from "./app-dom.js";
import { short } from "./app-kit.js";

const ASSET_LABELS = { sol: "SOL", usdc: "USDC" };
const editors = new WeakMap();

function requestEditor(controller, scope, codec) {
  const prior = editors.get(controller);
  if (prior?.scope === scope) return prior;
  const editor = { scope, codec, text: "", checked: false, asset: "" };
  editors.set(controller, editor);
  return editor;
}

function requestPreview(out, request, requestState, editor, close) {
  const { privateSolanaRequestInput } = editor.codec;
  const { cluster, amount, receiver, asset } = request;
  const network = cluster === "mainnet" ? "Solana Mainnet" : "Solana Devnet";
  const scope = requestState(request);
  const assetSelect = asset ? null : el("select", { "aria-label": "Requested asset", class: "input" },
    el("option", { value: "" }, "Choose SOL or USDC"),
    ...Object.entries(ASSET_LABELS).map(([id, label]) => el("option", { value: id }, label)));
  if (assetSelect) assetSelect.value = editor.asset;
  const explain = el("p", { class: "small muted" });
  const use = el("button", { type: "button", class: "btn primary" }, "Use request details");
  function update() {
    const input = privateSolanaRequestInput(request, assetSelect?.value);
    use.disabled = !input || !scope.apply;
    explain.textContent = scope.error || (input && scope.hasDraft
      ? "Using these details replaces your current private Solana draft."
      : asset ? "Check the amount and address with the sender before paying."
      : "This link does not name an asset. Confirm SOL or USDC with the sender.");
  }
  assetSelect?.addEventListener("change", () => {
    editor.asset = assetSelect.value;
    update();
  });
  use.addEventListener("click", () => {
    const input = privateSolanaRequestInput(request, assetSelect?.value);
    if (!use.isConnected || !input) return;
    const apply = requestState(request).apply;
    if (apply) {
      close();
      apply(input);
    }
  });
  out.replaceChildren(el("p", {}, network), el("p", {}, amount + (asset ? " " + ASSET_LABELS[asset] : "")),
    el("code", { class: "mono" }, short(receiver)), ...[assetSelect, explain, use].filter(Boolean));
  update();
}

export function privateSolanaRequestImport(scope, controller, requestState, codec) {
  if (!codec) return null;
  const editor = requestEditor(controller, scope, codec);
  const field = el("input", { class: "input", type: "text", inputmode: "url",
    autocomplete: "off", spellcheck: "false", maxlength: "300", value: editor.text });
  const out = el("div", { "aria-live": "polite", class: "send-inline" });
  field.addEventListener("input", () => {
    Object.assign(editor, { text: field.value, checked: false, asset: "" });
    out.replaceChildren();
  });
  const close = () => {
    Object.assign(editor, { text: "", checked: false, asset: "" });
    details.open = false;
  };
  const check = () => {
    const request = codec.readPrivateSolanaRequest(field.value);
    editor.checked = true;
    if (!request || request.error) {
      out.replaceChildren(el("p", { class: "small muted" }, request?.error || "Paste a private Solana payment link."));
    } else requestPreview(out, request, requestState, editor, close);
  };
  field.addEventListener("keydown", event => {
    if (event.key === "Enter") { event.preventDefault(); check(); }
  });
  const details = el("details", { class: "send-inline", "data-disclosure-key": "sol-request:" + scope },
    el("summary", {}, "Open payment request"),
    el("label", { class: "field" }, el("span", {}, "Payment request link"), field),
    el("button", { type: "button", class: "btn", onclick: check }, "Check request"), out);
  if (editor.checked) check();
  return details;
}
