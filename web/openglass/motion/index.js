import { animate as animateMini } from "motion/mini";
import { installPlanCardLight } from "../../plan-card-light.js";
import { installConfirmation } from "./confirm.js";
import { installEdgeLight } from "./edge-light.js";
import { installIndicator } from "./indicator.js";
import { installList } from "./list.js";
import { installMessage } from "./message.js";
import { installPopover } from "./popover.js";
import { installPress } from "./press.js";
import { installRowMenu } from "./row-menu.js";
import { installScreen } from "./screen.js";
import { installSection } from "./section.js";
import { installSheet } from "./sheet.js";
import { installSwipe } from "./swipe.js";
import { installTooltip } from "./tooltip.js";

export function changesElements(record) {
  for (const node of record.addedNodes) if (node.nodeType === 1) return true;
  for (const node of record.removedNodes) if (node.nodeType === 1) return true;
  return false;
}

export function installMotion(root, animate = animateMini) {
  const press = installPress(root);
  const screen = installScreen(root);
  const sheet = installSheet(root);
  const confirmation = installConfirmation(root);
  const indicator = installIndicator(root, animate);
  const popover = installPopover(root, animate);
  const tooltip = installTooltip(root);
  const rowMenu = installRowMenu(root);
  const list = installList(root);
  const section = installSection(root);
  const edgeLight = installEdgeLight(root);
  const planCardLight = installPlanCardLight(root);
  const swipe = installSwipe(root);
  const message = installMessage(root);
  const owners = [press, screen, sheet, confirmation, indicator, popover, tooltip, rowMenu, list,
    section, edgeLight, planCardLight, swipe, message];
  const doc = root.ownerDocument ?? root;
  let destroyed = false;
  const observer = new doc.defaultView.MutationObserver(records => {
    if (records.some(record => record.type === "attributes" || changesElements(record))) {
      sync();
      return;
    }
    // Text alone can invalidate a tooltip or the last visible chat message.
    tooltip.sync();
    if (records.some(record => record.target.closest?.(".chat-log"))) message.sync();
  });
  observer.observe(doc.body, { subtree: true, childList: true, attributes: true,
    attributeFilter: ["open", "aria-current", "aria-selected", "aria-pressed", "hidden", "inert",
      "class", "role", "data-motion-static", "data-theme"] });

  function sync() {
    // An explicit draw already sees the mutations queued before it.
    observer.takeRecords();
    if (!destroyed) for (const owner of owners) owner.sync?.();
  }

  return {
    navigate: screen.navigate,
    openOverlay: sheet.open,
    confirmCopy: confirmation.confirmCopy,
    confirmApproval: confirmation.confirmApproval,
    sync,
    settle() { for (const owner of owners) owner.settle(); },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      observer.disconnect();
      for (const owner of owners) owner.destroy();
    },
  };
}
