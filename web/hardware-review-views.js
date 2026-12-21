function staticPanel(markup) {
  const template = document.createElement("template");
  template.innerHTML = markup;
  return template.content.firstElementChild;
}

const paymentMarkup = heading => `
<article class="hw-review-panel" aria-labelledby="payment-title">
  <header class="hw-review-amount">
    <${heading} id="payment-title"></${heading}>
    <p id="payment-network" class="hw-review-network"></p>
    <p id="payment-amount" class="hw-review-total"></p>
    <p id="payment-visibility" class="hw-review-visibility"></p>
  </header>
  <dl class="hw-review-details">
    <div><dt>Recipient</dt><dd>
      <span id="recipient-name"></span>
      <details data-key="hardware-review-address">
        <summary id="show-address" data-key="hardware-review-show-address"></summary>
        <div id="recipient-parts" hidden></div>
        <code id="recipient-address" class="hw-review-address"></code>
        <button id="copy-address" class="hw-review-button" type="button"
          data-key="hardware-review-copy-address"></button>
        <p id="copy-status" class="hw-review-copy-status" role="status"></p>
      </details>
    </dd></div>
    <div><dt>Network fee</dt><dd id="payment-fee"></dd></div>
    <div id="fee-payer-row" hidden><dt>Fee payer</dt><dd id="fee-payer"></dd></div>
    <div><dt>Signing devices</dt><dd>
      <ul class="hw-review-devices" role="list" aria-label="Selected devices">
        <li><span id="first-selected-device"></span>
          <span id="first-device-status" class="hw-review-device-note"></span></li>
        <li><span id="second-selected-device"></span>
          <span id="second-device-status" class="hw-review-device-note"></span></li>
      </ul>
      <p id="unselected-device" class="hw-review-device-note"></p>
    </dd></div>
  </dl>
  <div id="payment-result" class="hw-review-result" role="status" aria-atomic="true"
    data-tone="neutral">
    <p id="payment-status-label" class="hw-review-result-title"></p>
    <p id="payment-signing-progress" class="hw-review-device-note"></p>
    <p id="payment-status-note"></p>
  </div>
</article>`;

const replacementMarkup = (heading, subheading) => `
<article class="hw-review-panel" aria-labelledby="replacement-title">
  <header class="hw-review-amount">
    <${heading} id="replacement-title">Wallet replacement</${heading}>
    <p id="replacement-device" class="hw-review-network"></p>
  </header>
  <div class="hw-replacement-wallets">
    <div><${subheading}>Old wallet</${subheading}><p id="old-wallet-name"></p></div>
    <div><${subheading}>Replacement wallet</${subheading}><p id="replacement-wallet-name"></p></div>
  </div>
  <ul id="replacement-networks" class="hw-replacement-networks" role="list"
    aria-label="Network reconciliation"></ul>
  <div id="replacement-result" class="hw-review-result" role="status" aria-atomic="true"
    data-tone="neutral">
    <p id="replacement-status-label" class="hw-review-result-title"></p>
    <p id="replacement-status-note"></p>
  </div>
</article>`;

function fields(panel) {
  const find = id => panel.querySelector("#" + id);
  const write = (id, value) => { find(id).textContent = value; };
  return { find, write };
}

function showStatus(panel, prefix, status) {
  const { find, write } = fields(panel);
  find(`${prefix}-result`).dataset.tone = status.tone;
  write(`${prefix}-status-label`, status.label);
  write(`${prefix}-status-note`, status.note);
}

// Flex shows a private SOL recipient as three 33-byte hexadecimal fields.
// Keep the original address separate for exact selection and clipboard access.
function showRecipientParts(container, payment) {
  container.replaceChildren();
  container.hidden = payment.path !== "private-solana" || !/^[a-f0-9]{198}$/i.test(payment.address);
  if (container.hidden) return;
  for (let part = 0; part < 3; part++) {
    const label = document.createElement("span");
    label.textContent = "Recipient, part " + (part + 1) + " of 3";
    const value = document.createElement("code");
    value.className = "hw-review-address";
    value.textContent = payment.address.slice(part * 66, (part + 1) * 66);
    container.append(label, value);
  }
  container.append("Full address");
}

// Render the caller's presentation data. These views never derive a payment or wallet state.
export function hardwarePaymentView({ nested = false } = {}) {
  const panel = staticPanel(paymentMarkup(nested ? "h3" : "h2"));
  const { find, write } = fields(panel);
  const address = find("recipient-address");
  let copied, copyFailed;
  find("copy-address").addEventListener("click", async () => {
    const value = address.textContent;
    let message = copyFailed;
    try {
      await navigator.clipboard.writeText(value);
      message = copied;
    } catch { /* Leave the address open for manual copying. */ }
    if (value === address.textContent) write("copy-status", message);
  });
  return { panel, showPayment(payment) {
    write("payment-title", payment.wallet);
    write("payment-network", payment.network);
    write("payment-amount", payment.amount);
    write("payment-visibility", payment.kind);
    write("recipient-name", payment.recipient);
    write("show-address", payment.addressLabel);
    showRecipientParts(find("recipient-parts"), payment);
    write("recipient-address", payment.address);
    write("copy-address", payment.copyLabel);
    write("copy-status", "");
    write("payment-fee", payment.fee);
    write("fee-payer", payment.payer ?? "");
    find("fee-payer-row").hidden = !payment.payer;
    write("first-selected-device", payment.first);
    write("second-selected-device", payment.second);
    write("unselected-device", payment.unselected);
    copied = payment.copied;
    copyFailed = payment.copyFailed;
  }, showStatus(status) {
    write("first-device-status", status.firstDeviceNote);
    write("second-device-status", status.secondDeviceNote);
    write("payment-signing-progress", status.progress);
    showStatus(panel, "payment", status);
  } };
}

function networkRow(id) {
  const row = staticPanel(`
    <li>
      <strong class="hw-replacement-network"></strong>
      <span class="hw-replacement-amount"></span>
      <span class="hw-replacement-state"></span>
      <details class="hw-replacement-transfer" hidden>
        <summary>Transfer details</summary>
        <dl class="hw-replacement-transfer-fields">
          <dt>Transfer status</dt><dd class="hw-replacement-transfer-status"></dd>
          <dt>Transfer reference</dt><dd class="hw-replacement-transfer-reference"></dd>
        </dl>
      </details>
    </li>`);
  const select = name => row.querySelector(".hw-replacement-" + name);
  const name = select("network");
  const amount = select("amount");
  const status = select("state");
  const details = select("transfer");
  const summary = details.querySelector("summary");
  const transferStatus = select("transfer-status");
  const reference = select("transfer-reference");
  status.id = id;
  details.dataset.key = id + "-transfer";
  summary.dataset.key = id + "-transfer-toggle";
  return { id, row, update(network) {
    name.textContent = network.name;
    amount.textContent = network.amount;
    status.textContent = network.state;
    summary.setAttribute("aria-label", network.name + " transfer details");
    details.hidden = !network.transferStatus;
    if (details.hidden) details.open = false;
    transferStatus.textContent = network.transferStatus ?? "";
    reference.textContent = network.transferStatus ? network.reference : "";
  } };
}

export function hardwareReplacementView({ nested = false } = {}) {
  const panel = staticPanel(nested ? replacementMarkup("h3", "h4") : replacementMarkup("h2", "h3"));
  const { find, write } = fields(panel);
  const list = find("replacement-networks");
  let rows = [];
  return { panel, showWallets(wallets) {
    write("old-wallet-name", wallets.old);
    write("replacement-wallet-name", wallets.replacement);
    const networks = wallets.networks;
    const sameRows = networks.length === rows.length
      && networks.every((network, i) => network.id === rows[i].id);
    if (!sameRows) {
      rows = networks.map(network => networkRow(network.id));
      list.replaceChildren(...rows.map(entry => entry.row));
    }
    networks.forEach((network, i) => rows[i].update(network));
  }, showDevice(device) {
    write("replacement-device", device);
  }, showStatus(status) {
    showStatus(panel, "replacement", status);
  } };
}
