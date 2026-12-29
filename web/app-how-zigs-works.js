import { interfaceIcon } from "./sidebar-icons.js";
import { el } from "./app-dom.js";
import { focusAfter, render } from "./app-loop.js";
import { chapters, GUIDE_SOURCE } from "./how-zigs-works-content.js";
import { guideDiagram } from "./how-zigs-works-diagrams.js";
import { journeyView, reliefIcon } from "./how-zigs-works-journeys.js";
import { paymentStory } from "./how-zigs-works-story.js";
import { guideMotion } from "./how-zigs-works-motion.js";

// Browser-session reading state only. Reusing this subtree preserves focus, chapter and
// animation through unrelated app redraws. This module never reads or changes wallet state.
let guide;

let open = false, dialog, entryHeading, enterLesson, syncLessonVisibility;
export function hasHowZigsWorks() { return open; }
function syncHeroFrame() {
  if (!dialog) return;
  const hero = document.querySelector(".welcome-new .home-hero");
  const rect = hero?.getBoundingClientRect();
  const fits = rect && rect.width >= 320 && rect.height >= 320
    && rect.top >= 0 && rect.left >= 0
    && rect.right <= window.innerWidth + 1 && rect.bottom <= window.innerHeight + 1;
  if (!fits) {
    dialog.removeAttribute("data-hero-fit");
    return;
  }
  const targetHeight = Math.min(window.innerHeight - 24, Math.max(rect.height, 680));
  const targetWidth = Math.min(window.innerWidth - 32, Math.max(rect.width, 1180));
  const left = Math.max(16, Math.min(rect.left, Math.round((window.innerWidth - targetWidth) / 2)));
  const top = Math.max(12, Math.min(rect.top, Math.round((window.innerHeight - targetHeight) / 2)));
  dialog.setAttribute("data-hero-fit", "true");
  dialog.style.setProperty("--hw-frame-left", Math.round(left) + "px");
  dialog.style.setProperty("--hw-frame-top", Math.round(top) + "px");
  dialog.style.setProperty("--hw-frame-width", Math.round(targetWidth) + "px");
  dialog.style.setProperty("--hw-frame-height", Math.round(targetHeight) + "px");
}
function setGuideVisible(visible) {
  open = visible;
  guide?.setAttribute("data-visible", String(visible));
  if (visible) syncHeroFrame();
  syncLessonVisibility?.();
}
function initialFocus(heading = null) {
  entryHeading?.removeAttribute("data-first-focus");
  entryHeading = heading;
  dialog?.querySelector('[data-key="home-how-close"]').toggleAttribute("data-first-focus", !heading);
  heading?.setAttribute("data-first-focus", "");
}
export function closeHowZigsWorks() {
  setGuideVisible(false);
  initialFocus();
}
function showGuide() {
  if (!open) dialog?.classList.add("home-how-enter");
  setGuideVisible(true);
  render();
}
export function openHowZigsWorks() {
  initialFocus();
  showGuide();
}
export function openZigsLesson(kind) {
  if (kind !== "privacy" && kind !== "recovery") return;
  howZigsWorksDialog();
  const heading = enterLesson(kind);
  if (open) focusAfter(heading.dataset.key, true);
  else {
    // App-loop's new-dialog path focuses data-first-focus and remembers the launcher.
    focusAfter(null);
    initialFocus(heading);
  }
  heading.setAttribute("data-reveal-lesson", "");
  showGuide();
}

// Reuse the app's modal focus, dismissal and background-scroll behavior.
export function howZigsWorksDialog() {
  if (!dialog || dialog.ownerDocument !== document) {
    dialog = el("section", { class: "dialog home-how-dialog home-how-enter", role: "dialog",
      "aria-modal": "true", "aria-labelledby": "home-how-title",
      onanimationend: (event) => {
        if (event.target === dialog && event.animationName === "home-how-fade")
          dialog.classList.remove("home-how-enter");
      } },
      el("header", { class: "home-how-heading" },
        el("h2", { id: "home-how-title" }, "How Zigs works"),
        el("button", { class: "icon-btn", type: "button", "data-first-focus": "",
          "data-key": "home-how-close", "aria-label": "Close How Zigs works", "data-interface-control": "",
          onclick: () => { closeHowZigsWorks(); render(); } }, interfaceIcon("close"))),
      el("div", { class: "home-how-content" }, howZigsWorks(el)));
    syncHeroFrame();
    window.addEventListener("resize", () => { if (open) syncHeroFrame(); });
  }
  return dialog;
}

export function howZigsWorks(el) {
  if (guide && guide.ownerDocument === document) return guide;
  let selected = 0;
  const number = (i) => String(i + 1).padStart(2, "0");
  const tabs = [];
  const panel = el("div", { class: "hw-panel", id: "hw-chapter", role: "tabpanel", tabindex: "0" });
  const position = el("span", { class: "hw-position", "aria-live": "polite", "aria-atomic": "true" });
  const experience = el("div", { class: "hw-experience", "data-view": "journeys", "data-visible": String(open), "data-paused": "false" });
  const root = el("section", { class: "hw-guide", id: "hw-reference", hidden: true, "aria-label": "How Zigs works: complete guide" });
  const nav = el("div", { class: "hw-tabs", role: "tablist", "aria-orientation": "vertical", "aria-label": "Guide chapters" });
  const chapterName = el("span", { class: "hw-menu-current" });
  const menu = el("details", { class: "hw-chapters" },
    el("summary", { "data-interface-control": "" }, "Chapters", chapterName, interfaceIcon("chevronDown")), nav);
  const mobile = () => typeof matchMedia === "function" && matchMedia("(max-width:900px)").matches;
  menu.open = !mobile();
  if (typeof matchMedia === "function") matchMedia("(max-width:900px)").addEventListener?.("change", event => {
    menu.open = !event.matches;
  });
  function choose(index, { focus = true, scroll = false } = {}) {
    selected = index;
    tabs.forEach((tab, i) => {
      tab.setAttribute("aria-selected", String(i === index));
      tab.tabIndex = i === index ? 0 : -1;
    });
    const chapter = chapters[index];
    panel.setAttribute("aria-labelledby", "hw-tab-" + chapter.id);
    panel.replaceChildren(chapterView(chapter, index));
    position.textContent = "Chapter " + number(index) + " of " + chapters.length;
    chapterName.textContent = chapter.nav;
    if (mobile()) menu.open = false;
    if (focus) (mobile() ? panel : tabs[index]).focus({ preventScroll: true });
    if (scroll) scrollReader();
  }
  function scrollReader(top = 0) {
    // The app owns URL fragments and body scrolling; move only the guide's own container.
    const scroller = experience.closest(".home-how-content");
    if (scroller) scroller.scrollTop = top;
  }
  chapters.forEach((chapter, i) => {
    const groups = { 0: "Fundamentals", 3: "Wallet operations", 5: "Protocols & reference" };
    if (groups[i]) nav.append(el("p", { class: "hw-nav-group", role: "presentation" }, groups[i]));
    const tab = el("button", { type: "button", role: "tab", class: "hw-tab",
      id: "hw-tab-" + chapter.id, "aria-controls": "hw-chapter",
      "data-key": "hw-tab-" + chapter.id, "aria-selected": i === 0 ? "true" : "false",
      tabindex: i === 0 ? "0" : "-1", onclick: () => choose(i, { scroll: true }),
      onkeydown: (event) => {
        const keys = { ArrowRight: (selected + 1) % chapters.length,
          ArrowLeft: (selected + chapters.length - 1) % chapters.length,
          ArrowDown: (selected + 1) % chapters.length, ArrowUp: (selected + chapters.length - 1) % chapters.length, Home: 0, End: chapters.length - 1 };
        if (!(event.key in keys)) return;
        event.preventDefault(); choose(keys[event.key]);
      },
    }, reliefIcon([1,0,5,3,7,2,3,4,0,2][i], "reference-icon-" + i),
      el("span", {}, chapter.nav), el("span", { class: "hw-tab-number", "aria-hidden": "true" }, number(i)));
    tabs.push(tab); nav.append(tab);
  });
  function chapterView(chapter, index) {
    const figure = el("figure", { class: "hw-figure" },
      el("div", { class: "hw-figure-top" }, el("span", { class: "hw-eyebrow" }, "An illustrated explanation"),
        el("span", { class: "hw-figure-index", "aria-hidden": "true" }, number(index) + " / 10")),
      guideDiagram(chapter.diagram),
      el("figcaption", {}, el("strong", {}, chapter.diagramTitle), el("p", {}, chapter.diagramNote)),
      el("ol", { class: "hw-stages" }, chapter.stages.map((stage, i) => el("li", { class: "hw-stage-" + (i + 1) },
        el("span", { "aria-hidden": "true" }, number(i)), stage))),
      el("div", { class: "hw-animation-controls" },
        el("span", { class: "hw-reduced-label" }, "Animation off · reduced motion"),
        el("span", { class: "hw-illustration-label" }, "Illustration only")));
    const sections = chapter.sections.map((part) => el("section", { class: "hw-text-section" },
      el("h4", {}, part.title),
      (part.paragraphs || []).map((text) => el("p", {}, text)),
      part.items ? el("ul", {}, part.items.map((text) => el("li", {}, text))) : null,
      part.rows ? el("div", { class: "hw-table-wrap" }, el("table", {},
        el("caption", { class: "sr-only" }, part.title),
        el("thead", {}, el("tr", {}, part.headings.map((text) => el("th", { scope: "col" }, text)))),
        el("tbody", {}, part.rows.map(([label, description]) => el("tr", {},
          el("th", { scope: "row" }, label), el("td", {}, description)))))) : null,
      part.terms ? el("dl", { class: "hw-glossary" }, part.terms.flatMap(([term, definition]) => [
        el("dt", {}, term), el("dd", {}, definition),
      ])) : null));
    const sources = el("aside", { class: "hw-sources", "aria-label": "Chapter sources" },
      el("p", { class: "hw-eyebrow" }, "Explore the technical source"),
      el("div", {}, chapter.sources.map(([file, anchor], i) => el("a", {
        href: "https://github.com/usezigs/ZigsOS/blob/" + GUIDE_SOURCE + "/" + file + (anchor ? "#" + anchor : ""),
        target: "_blank", rel: "noopener noreferrer", referrerpolicy: "no-referrer", "data-interface-control": "",
      }, (file === "PROTOCOL.md" ? "Protocol" : file === "PRIVACY.md" ? "Privacy model"
        : file === "ZOLANA.md" ? "Solana design" : "Messaging design")
        + (chapter.sources.filter(([name]) => name === file).length > 1 ? " · " + (i + 1) : ""), interfaceIcon("external")))),
      el("p", { class: "hw-source-note" }, "Opens GitHub. The site can see your IP address and the document you open."));
    const next = el("div", { class: "hw-pagination", "aria-label": "Chapter navigation" },
      el("button", { type: "button", class: "hw-page-button", disabled: index === 0,
        "data-key": "hw-previous", "data-interface-control": "", onclick: () => choose(index - 1, { scroll: true }) },
        interfaceIcon("back"), "Previous"),
      el("span", { class: "hw-page-count" }, number(index) + " / 10"),
      el("button", { type: "button", class: "hw-page-button hw-next", "data-key": "hw-next", "data-interface-control": "",
        onclick: () => choose(index === chapters.length - 1 ? 0 : index + 1, { scroll: true }) },
        index === chapters.length - 1 ? "Back to the basics" : "Next: " + chapters[index + 1].nav,
        interfaceIcon("forward")));
    return el("div", { class: "hw-layout" }, el("article", { class: "hw-article" },
        el("header", { class: "hw-chapter-heading" },
          el("p", { class: "hw-eyebrow" }, "Chapter " + number(index) + " · " + chapter.nav),
          el("h3", {}, chapter.title), el("p", { class: "hw-intro" }, chapter.intro)),
        el("div", { class: "hw-visual-column" }, figure),
        el("div", { class: "hw-takeaway" }, el("span", { class: "hw-eyebrow" }, "The key idea"),
          el("p", {}, chapter.takeaway)), ...sections, sources, next));
  }
  root.append(el("nav", { class: "hw-navigation", "aria-label": "How Zigs works" },
    el("div", { class: "hw-reference-brand" }, "The complete guide", el("span", {}, "10 chapters")),
    el("div", { class: "hw-navigation-meta" }, position), menu), panel);
  const openChapter = (id) => {
    const index = chapters.findIndex(chapter => chapter.id === id);
    choose(index < 0 ? 0 : index, { focus: false });
    switchView("reference"); panel.focus({ preventScroll: true });
  };
  const journeys = journeyView(el, openChapter);
  const story = paymentStory(el, openChapter);
  story.hidden = true;
  let currentMode = "journeys", paymentScroll = 0;
  const modeButtons = [];
  const modes = el("div", { class: "hw-view-choices", role: "group", "aria-label": "Guide view" });
  function switchView(mode) {
    if (currentMode === "payment") paymentScroll = experience.closest(".home-how-content")?.scrollTop || 0;
    experience.dataset.view = mode;
    root.hidden = mode !== "reference";
    journeys.element.hidden = mode !== "journeys";
    story.hidden = mode !== "payment";
    modeButtons.forEach(button => button.setAttribute("aria-pressed", String(button.dataset.view === mode)));
    currentMode = mode;
    syncLessonVisibility();
    scrollReader(mode === "payment" ? paymentScroll : 0);
  }
  syncLessonVisibility = () => {
    journeys.setActive(open && currentMode === "journeys");
  };
  enterLesson = (kind) => {
    const heading = journeys.openLesson(kind);
    switchView("journeys");
    return heading;
  };
  for (const [mode, label] of [["journeys", "Explore the journeys"], ["payment", "A payment walkthrough"], ["reference", "Complete guide"]]) {
    const compact = { journeys: "Journeys", payment: "Payment", reference: "Guide" };
    const button = el("button", { type: "button", "data-view": mode, "data-key": "hw-view-" + mode,
      "aria-controls": mode === "reference" ? "hw-reference" : mode === "payment" ? story.id : "hw-journeys",
      "aria-label": label, "aria-pressed": String(mode === "journeys"), onclick: () => switchView(mode) },
    el("span", { class: "hw-view-label" }, label),
    el("span", { class: "hw-view-label-compact", "aria-hidden": "true" }, compact[mode]));
    modeButtons.push(button); modes.append(button);
  }
  const pause = el("button", { type: "button", class: "hw-pause", "data-key": "hw-pause",
    onclick: () => {
      const paused = experience.dataset.paused !== "true";
      experience.dataset.paused = String(paused);
      pause.textContent = paused ? "Resume diagrams" : "Pause diagrams";
    },
  }, "Pause diagrams");
  experience.append(el("div", { class: "hw-toolbar" }, modes,
    el("div", { class: "hw-toolbar-motion" }, pause,
      el("span", { class: "hw-reduced-label" }, "Animation off · reduced motion"))), journeys.element, story, root);
  guide = experience;
  choose(0, { focus: false });
  guideMotion(experience);
  window.addEventListener("pagehide", event => { if (!event.persisted) journeys.destroy(); });
  return experience;
}
