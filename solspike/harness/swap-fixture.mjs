// Loaded only by the loopback development server, never by web/app.js.
import { renderSide } from '/app-shell.js';
import { createSwap } from '/app-swap.js';
import { MockSwapProvider } from '/swap-model.js';
import { ui } from '/app-state.js';

ui.tab = 'swap'; renderSide();
const params = new URLSearchParams(location.search);
const scenario = params.get('scenario') || 'private';
if (['dark', 'light'].includes(params.get('theme'))) {
  document.documentElement.dataset.theme = params.get('theme');
}
await mountSwapflow(scenario);
document.getElementById('engine-text').textContent = 'Isolated swap fixture · synthetic wallet';
// Importing the shared widgets also imports the app render loop. A background focus redraw
// must not replace this isolated fixture with the unbooted app's loading screen.
document.getElementById('app').replaceChildren = () => {};
window.swapHarnessReady = true;

async function mountSwapflow(scenario) {
  const engine = await import('/pkg/zigs_engine.js');
  const bytes = await (await fetch('/pkg/zigs_engine_bg.wasm')).arrayBuffer();
  await engine.default({ module_or_path: bytes });
  const { setZ } = await import('/app-engine.js');
  const { setGkeys } = await import('/app-keystore.js');
  const { swapJournal } = await import('/app-swap-store.js');
  setZ(engine);
  const gid = 'swapflow-fixture-' + scenario;
  const secret = btoa(String.fromCharCode(...new Uint8Array(32).fill(7))).replace(/=+$/, '');
  setGkeys({ [gid]: secret });
  const sol = '7DYCAhqwQSKqqL1h8V1XmY1BTcMWxrASQYKNMy87jeg3';
  const ua = 'u1' + 'q'.repeat(105);
  const proposalKey = 'swapflow-proposal:' + gid;
  const requests = [];
  let zecProposals = 0;
  const statusKey = 'swapflow-status:' + gid;
  let status = sessionStorage.getItem(statusKey) || 'PENDING_DEPOSIT', routing = null,
    receipt = null,
     proposed = JSON.parse(sessionStorage.getItem(proposalKey) || 'null'), view, usdcSwap;
  const provider = new MockSwapProvider({ fail: scenario === 'error' });
  provider.openSwap = async (ask) => {
    requests.push(ask);
    routing = ask.confidentiality;
    if (ask.to === 'usdc') {
      usdcSwap = { to: 'usdc', confidentiality: routing, amountIn: ask.amountAtomic,
        amountOut: '16000000', minAmountOut: '15920000', recipient: ask.recipient,
        refundTo: ask.refundTo, depositAddress: '8DYCAhqwQSKqqL1h8V1XmY1BTcMWxrASQYKNMy87jeg3',
        deadline: new Date(Date.now() + 6 * 3600_000).toISOString(),
        correlationId: 'synthetic-usdc-receipt' };
      return usdcSwap;
    }
    const asset = ask.from === 'sol';
    return { confidentiality: routing, amountIn: ask.amountAtomic,
      amountOut: asset ? '20000000' : '50000000',
      minAmountOut: asset ? '19900000' : '49750000', recipient: ask.recipient,
      refundTo: ask.refundTo, depositAddress: asset ? sol : 't1' + 'a'.repeat(33),
      deadline: new Date(Date.now() + 6 * 3600_000).toISOString(),
      correlationId: 'synthetic-swapflow-receipt',
         signature: 'synthetic-not-a-provider-signature' };
  };
  function savedSwapState(saved) {
    const usdc = usdcSwap || (saved?.to === 'usdc' ? saved : null);
    return { ...(usdc ? { ...usdc, from: 'sol', plain: true, fundingEnabled: true } : {}),
      confidentiality: routing ?? saved?.confidentiality ?? 'public' };
  }
  provider.swapStatus = async () => ({
    status, swap: savedSwapState(view?.model.value.live?.swap),
    originTxs: proposed ? ['ab'.repeat(32)] : [],
    destinationTxs: status === 'SUCCESS' ? ['cd'.repeat(32)] : [],
    ...(status === 'REFUNDED' ? { refundedAmount: '99500000',
      refundReason: 'DEADLINE_EXCEEDED' } : {}),
  });
  const context = { id: gid, name: 'Example wallet · synthetic',
    threshold: '2 of 3 device approvals', network: scenario === 'testnet' ? 'testnet' : 'mainnet',
    preferredFrom: 'sol',
    networks: scenario === 'testnet' ? 'Zcash Testnet · Solana Devnet' : 'Zcash Mainnet',
    live: scenario !== 'quotes', usdcLive: scenario === 'usdc-live', payout: scenario ===
      'testnet' ? {
       reason: 'A mainnet wallet is required.' } : { address: ua },
    journal: scenario === 'save-error' ? { load: async () => [], save: async () => {
       throw Error('Synthetic quota failure'); } } : swapJournal,
    receipt: () => receipt,
    zec: { recipient: sol, refundTo: 't1' + 'a'.repeat(33), pay: () => { zecProposals++; } },
    solGroup: { mode: scenario === 'plain' ? 'plain' : 'private', refundTo: sol,
      refundLabel: 'Public fee address of device 1', balanceAtomic: '250000000',
      ready: () => null,
      pay: async (swap) => { proposed = { id: 'synthetic-withdrawal', deposit: swap.depositAddress,
        word: '1 of 2 device approvals' }; sessionStorage.setItem(proposalKey,
           JSON.stringify(proposed)); return proposed.id; },
      proposal: (id) => proposed?.id === id ? proposed : null,
      proposalForDeposit: (address) => proposed?.deposit === address ? proposed : null } };
  view = createSwap(context, provider);
  document.getElementById('app').replaceChildren(view.element);
  window.swapFixture = { ...view, context, requests,
    get zecProposals() { return zecProposals; },
    async status(next) {
      status = next;
      sessionStorage.setItem(statusKey, next);
      await view.model.readSwap(view.model.value.live);
    },
    async routing(next) { routing = next; await view.model.readSwap(view.model.value.live); },
    receipt(next) { receipt = next; view.setContext(context); } };
}
