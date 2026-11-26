// Original, fixed educational geometry. All explanations belong to the reader.
const privacy = `
  <div class="hw-lesson-art-rig">
    <div class="hw-lesson-art-base">
      <div class="hw-lesson-art-bay">
        <span>Recipient details</span><i></i><i></i>
      </div>
      <div class="hw-lesson-art-bay">
        <span>On-chain record</span><i></i><i></i><i></i>
      </div>
      <div class="hw-lesson-art-cover hw-lesson-art-metal">
        <span></span><div></div>
      </div>
    </div>
  </div>`;

const deposit = `
  <div class="hw-lesson-art-rig">
    <div class="hw-lesson-art-base">
      <div class="hw-lesson-art-bay">
        <span>Source detail</span><i></i><i></i>
      </div>
      <div class="hw-lesson-art-bay">
        <span>Shielded recipient</span><i></i><i></i>
      </div>
      <div class="hw-lesson-art-cover hw-lesson-art-metal">
        <b>Source</b><div></div>
      </div>
      <div class="hw-lesson-art-cover hw-lesson-art-fixed-cover hw-lesson-art-metal">
        <b>Recipient</b><div></div>
      </div>
    </div>
  </div>`;

const copy = (label, extra = "") => `
  <span class="hw-lesson-art-copy hw-lesson-art-metal${extra}"><b>${label}</b><i></i></span>`;
const recovery = `
  <div class="hw-lesson-art-rig">
    <div class="hw-lesson-art-base">
      <div class="hw-lesson-art-seat"><span>A</span>${copy("A")}</div>
      <div class="hw-lesson-art-seat hw-lesson-art-seat-b"><span>B</span>${copy("B")}</div>
      <div class="hw-lesson-art-seat"><span>C</span></div>
      ${copy("A", " hw-lesson-art-duplicate")}
    </div>
  </div>`;

const approval = `
  <div class="hw-lesson-art-rig">
    <div class="hw-lesson-art-base">
      <div class="hw-lesson-art-seat"><span>A</span>${copy("A")}</div>
      <div class="hw-lesson-art-seat hw-lesson-art-approval-b"><span>B</span>${copy("B")}</div>
      <div class="hw-lesson-art-seat hw-lesson-art-approval-c"><span>C</span>${copy("C")}</div>
    </div>
  </div>`;

const scenes = {
  privacy: { markup: privacy, lastPose: 1 },
  deposit: { markup: deposit, lastPose: 1 },
  recovery: { markup: recovery, lastPose: 2 },
  approval: { markup: approval, lastPose: 2 },
};

export function createLessonArt(kind) {
  if (!Object.hasOwn(scenes, kind)) throw new RangeError("Unknown lesson artwork");
  const { markup, lastPose } = scenes[kind];
  const element = document.createElement("div");
  element.className = "hw-lesson-art";
  element.setAttribute("aria-hidden", "true");
  element.dataset.art = kind;
  element.dataset.pose = "0";
  element.innerHTML = markup;

  function render(index, animate = false) {
    if (!Number.isInteger(index) || index < 0 || index > lastPose) return;
    element.toggleAttribute("data-animate", animate === true);
    element.dataset.pose = String(index);
  }

  return { element, render };
}
