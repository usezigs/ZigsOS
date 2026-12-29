// Educational UI only: fixed examples and document-local reading progress.
import { flows } from "./how-zigs-works-journey-content.js";
import { guideDiagram } from "./how-zigs-works-diagrams.js";
import { icon } from "./how-zigs-works-icons.js";
import { interfaceIcon } from "./sidebar-icons.js";
import { createLesson } from "./how-zigs-works-lessons.js";

const numbers = index => String(index + 1).padStart(2, "0");
const diagrams = { create: "dkg", verify: "verify", approve: "payment", recover: "recovery" };
const lessonTargets = {
  privacy: { flow: "zcash-zolana", step: "shield" },
  deposit: { flow: "zcash-zolana", step: "deposit" },
  approval: { flow: "setup", step: "approve" },
  recovery: { flow: "setup", step: "recover" },
};

export function reliefIcon(index, prefix) {
  const node = document.createElement("span");
  node.className = "hw-relief";
  node.setAttribute("aria-hidden", "true");
  node.innerHTML = icon(index, prefix);
  return node;
}

export function journeyView(el, openChapter) {
  let selected = 0, visible = false, activeLesson = null;
  const lessons = new Map();
  const root = el("section", { class: "hw-journeys", id: "hw-journeys", "aria-label": "Explore the journeys" });
  const position = el("span", { class: "hw-position", "aria-live": "polite" });
  const panel = el("section", { class: "hw-journey-panel", id: "hw-journey-panel", tabindex: "-1" });
  const tabs = [];
  const track = el("div", { class: "hw-journey-choices", role: "group", "aria-labelledby": "hw-journey-label" });
  const icons = [0, 1, 3, 4, 7];
  const stepPositions = new Map();
  const picker = el("select", { id: "hw-journey-picker", "aria-controls": "hw-journey-panel",
    onchange: event => choose(Number(event.target.value)) },
    flows.map((flow, i) => el("option", { value: String(i) }, flow.label + (flow.status ? " · " + flow.status : ""))));

  function setLesson(lesson) {
    if (activeLesson !== lesson) activeLesson?.setActive(false);
    activeLesson = lesson;
    lesson?.setActive(visible);
  }

  function choose(index, focus = false, stepId) {
    setLesson(null);
    selected = (index + flows.length) % flows.length;
    picker.value = String(selected);
    tabs.forEach((tab, i) => tab.setAttribute("aria-pressed", String(i === selected)));
    const flow = flows[selected];
    position.textContent = numbers(selected) + " / " + numbers(flows.length - 1);
    panel.setAttribute("aria-label", flow.label + " journey");
    const progress = stepId ? flow.steps.findIndex(step => step.id === stepId) : stepPositions.get(flow.id) || 0;
    const artHost = el("div", { class: "hw-journey-art-host" });
    const caption = el("p", { class: "hw-journey-caption", id: "hw-step-caption" });
    const stageButtons = [];
    const copy = el("div", { class: "hw-step-copy" });
    const illustration = el("figure", { class: "hw-journey-figure", "aria-labelledby": "hw-step-caption" }, artHost);
    const stageLabel = el("p", { class: "hw-eyebrow", "aria-live": "polite", "aria-atomic": "true" });
    const stages = el("div", { class: "hw-step-controls", role: "group", "aria-label": flow.label + " steps" });
    const steps = flow.steps;
    const previous = el("button", { type: "button", class: "hw-page-button", "data-key": "hw-step-previous",
      'data-interface-control': '', onclick: () => turnPage(current - 1) }, interfaceIcon('back'), "Previous step");
    const next = el("button", { type: "button", class: "hw-page-button hw-next", "data-key": "hw-step-next",
      'data-interface-control': '', onclick: () => turnPage(current + 1) }, "Next step", interfaceIcon('forward'));
    const story = el("div", { class: "hw-journey-story" }, copy,
      el("div", { class: "hw-step-pagination" }, previous, next));
    const stage = el("div", { class: "hw-journey-stage" }, illustration, story);
    let current = progress;
    function turnPage(index) {
      pick(index);
      const title = stage.querySelector("h4");
      title.focus({ preventScroll: true });
      title.scrollIntoView({ block: "center", behavior: "instant" });
    }
    function pick(index, focusStep = false) {
      current = Math.max(0, Math.min(index, steps.length - 1));
      stepPositions.set(flow.id, current);
      const step = steps[current];
      stageLabel.textContent = "Step " + (current + 1) + " of " + steps.length + " · " + step.title;
      stageButtons.forEach((button, i) => button.setAttribute("aria-pressed", String(i === current)));
      const kind = Object.keys(lessonTargets).find(name =>
        lessonTargets[name].flow === flow.id && lessonTargets[name].step === step.id);
      const link = el("button", { type: "button", class: "hw-read-more", "data-key": "hw-step-reference", 'data-interface-control': '',
        onclick: () => openChapter(step.docs) }, step.link, interfaceIcon('forward'));
      stage.classList.toggle("hw-journey-stage-lesson", !!kind);
      if (kind) {
        if (!lessons.has(kind)) lessons.set(kind, createLesson(el, kind));
        const lesson = lessons.get(kind);
        copy.replaceChildren(link);
        stage.replaceChildren(lesson.element, story);
        setLesson(lesson);
      } else {
        setLesson(null);
        caption.textContent = "Illustration · " + step.caption;
        const art = diagrams[step.art];
        artHost.replaceChildren(guideDiagram(art || step.art, { flow: !art, phase: step.id, prefix: "journey-" + flow.id + "-" + step.id }));
        copy.replaceChildren(el("h4", { tabindex: "-1" }, step.title), caption,
          el("p", { class: "hw-step-description" }, step.copy), link);
        if (stage.firstChild !== illustration) stage.replaceChildren(illustration, story);
      }
      previous.disabled = current === 0;
      next.disabled = current === steps.length - 1;
      if (focusStep) stageButtons[current].focus({ preventScroll: true });
    }
    steps.forEach((step, i) => {
      const button = el("button", { type: "button", class: "hw-step-choice", "aria-pressed": "false",
        "data-key": "hw-step-" + flow.id + "-" + step.id, onclick: () => pick(i),
        onkeydown: event => {
          const keys = { ArrowRight: (i + 1) % steps.length, ArrowLeft: (i + steps.length - 1) % steps.length,
            Home: 0, End: steps.length - 1 };
          if (!(event.key in keys)) return;
          event.preventDefault(); pick(keys[event.key], true);
        } }, el("span", {}, numbers(i)), step.nav || step.title);
      stageButtons.push(button); stages.append(button);
    });
    panel.replaceChildren(el("header", { class: "hw-journey-heading" },
      el("div", {}, el("h3", {}, flow.title), stageLabel),
      el("div", {}, flow.status ? el("span", { class: "hw-preview-label" }, flow.status) : null,
        el("p", {}, flow.description))), stages,
      stage,
      el("p", { class: "hw-journey-disclaimer" }, "Illustration only · No wallet access or actions"));
    pick(progress);
    if (focus) tabs[selected].focus({ preventScroll: true });
  }
  flows.forEach((flow, i) => {
    const tab = el("button", { type: "button", class: "hw-journey-choice", "aria-pressed": "false",
      "aria-controls": "hw-journey-panel", "data-key": "hw-journey-" + flow.id, 'data-interface-control': '',
      onclick: () => choose(i), onkeydown: event => {
        const keys = { ArrowRight: (i + 1) % flows.length, ArrowDown: (i + 1) % flows.length,
          ArrowLeft: (i + flows.length - 1) % flows.length, ArrowUp: (i + flows.length - 1) % flows.length,
          Home: 0, End: flows.length - 1 };
        if (!(event.key in keys)) return;
        event.preventDefault(); choose(keys[event.key], true);
      } }, reliefIcon(icons[i], "journey-icon-" + i),
      el("span", {}, el("strong", {}, flow.label), el("small", {}, flow.summary)),
      el("span", { class: "hw-choice-number", "aria-hidden": "true" }, numbers(i)));
    tabs.push(tab); track.append(tab);
  });
  const navigation = el("nav", { class: "hw-journey-navigation", "aria-label": "Journeys" },
    el("div", { class: "hw-explore-label" },
      el("label", { for: "hw-journey-picker", id: "hw-journey-label" }, "Choose a journey"), position),
    el("div", { class: "hw-journey-picker" }, picker), track);
  root.append(el("header", { class: "hw-overview-intro" },
    el("div", {}, el("h3", {}, "Shared control, step by step"),
      el("p", {}, "From your first signing share to a private conversation")),
    el("button", { type: "button", class: "hw-reference-link", "data-key": "hw-open-reference", 'data-interface-control': '',
      onclick: () => openChapter("shared-control") }, "Complete guide", interfaceIcon('forward'))),
    el("div", { class: "hw-journey-workspace" }, navigation, panel));
  choose(0);
  return {
    element: root,
    openLesson(kind) {
      const target = lessonTargets[kind];
      choose(flows.findIndex(flow => flow.id === target.flow), false, target.step);
      return activeLesson.heading;
    },
    setActive(on) {
      visible = on;
      activeLesson?.setActive(on);
    },
    destroy() {
      for (const lesson of lessons.values()) lesson.destroy();
      lessons.clear();
    },
  };
}
