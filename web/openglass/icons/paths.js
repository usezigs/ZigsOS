const mass = (d, options) => ({ d, ...options });
const fold = d => mass(d, { opacity: .4 });
const line = (d, part) => ({ d, stroke: true, ...(part && { part, pathLength: 1 }) });
const sizes = (size24, size16) => ({ size24, ...(size16 && { size16 }) });

const lockBody = "M7.5 11H19v8a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3v-5.5Z" +
  " M12 14a1.5 1.5 0 0 0-1 2.62V19h2v-2.38A1.5 1.5 0 0 0 12 14Z";
const lockBodyDense = "M8 11H19v8a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3v-5Z" +
  " M12 14a1.75 1.75 0 0 0-1.25 3v2.5h2.5V17A1.75 1.75 0 0 0 12 14Z";
const shackle = "M7 11V7a5 5 0 0 1 10 0v4h-2.5V7a2.5 2.5 0 0 0-5 0v4Z";
const openShackle = mass(shackle, { part: "shackle", transform: "rotate(30 17 11)" });
const tray = "M3 14h3v3.5A1.5 1.5 0 0 0 7.5 19h9a1.5 1.5 0 0 0 1.5-1.5V14h3v4a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4Z";
const docket = "M7 2h8l5 5v12a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3V5a3 3 0 0 1 3-3Z";
const stamp = " M9 12a.88.88 0 0 0-1.24 1.24l2.5 2.5a.88.88 0 0 0 1.24 0l5-5a.88.88 0 0 0-1.24-1.24l-4.38 4.38Z";
const qrFinder = "M3 5a2 2 0 0 1 2-2h5v7H3Zm2.5.5v2h2v-2Z";
const qrFinders = qrFinder + " M14 3h5a2 2 0 0 1 2 2v5h-7Zm2.5 2.5v2h2v-2Z" +
  " M3 14h7v7H5a2 2 0 0 1-2-2Zm2.5 2.5v2h2v-2Z";
const eye = "M2 12c2.5-4 6-6.5 10-6.5s7.5 2.5 10 6.5c-2.5 4-6 6.5-10 6.5S4.5 16 2 12Z";

const paths = {
  shield: sizes([mass("M12 2 21 5.5V7l-5.5 5.5 1.5 1.5 4-4v2.5c0 4-4 7-9 9.5-5-2.5-9-5.5-9-9.5v-7Z")], [
    mass("M12 2 21 5.5V7l-6 6 2 2 4-4v1.5c0 4-4 7-9 9.5-5-2.5-9-5.5-9-9.5v-7Z"),
  ]),
  "shield-off": sizes([mass(
    "M12 2 20 5 5 20 2.5 17.5l2-2A8 8 0 0 1 3 12V5.5Z" +
    " M21 10.5V12c0 4.5-4 7.5-9 10a23 23 0 0 1-4.5-3Z",
  )]),
  vault: sizes([mass(
    "M6 3h12a3 3 0 0 1 3 3v12a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3Z" +
    " M13 9.17a3 3 0 1 0 1.83 1.83l2.17-2.17-1.5-1.5Z",
  )], [mass(
    "M6 3h12a3 3 0 0 1 3 3v12a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3Z" +
    " M13 8.75a3.5 3.5 0 1 0 2.25 2.25l2.25-2.25-1.75-1.75Z",
  )]),
  lock: sizes([mass(lockBody), mass(shackle, { part: "shackle" })], [
    mass(lockBodyDense), mass("M6.5 11V7.5a5.5 5.5 0 0 1 11 0V11h-3V7.5a2.5 2.5 0 0 0-5 0V11Z",
      { part: "shackle" }),
  ]),
  "lock-open": sizes([mass(lockBody), openShackle], [mass(lockBodyDense), openShackle]),
  send: sizes([
    mass(tray),
    mass("M12 2h10v10l-3.5-3.5-7 7L8 12l7-7Z"),
    fold("M7 14 9 16l-3 3H3.5c.5-2 1.5-3.5 3.5-5Z"),
  ]),
  receive: sizes([
    mass(tray),
    mass("M18.5 2 22 5.5l-7 7 3.5 3.5h-10V6L12 9.5Z"),
    fold("M20 9 17 12l2 2c1.5-2 2-3.5 1-5Z"),
  ]),
  swap: sizes([
    mass("M2 8.5 5.5 5H14V2l8 5.5-8 5.5V9H6l-4 4Z", { part: "swap-top" }),
    mass("M22 15.5 18.5 19H10v3l-8-5.5 8-5.5v4h8l4-4Z", { part: "swap-bottom" }),
  ]),
  devices: sizes([
    mass("M4.5 3H16a2 2 0 0 1 2 2v2h-3V6H5.5v8H11l-3 3H2v-2l.5-.5V5a2 2 0 0 1 2-2Z"),
    mass("M15 9h5a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-6a2 2 0 0 1-2-2v-7Z M15 12v6h4v-6Z"),
  ], [
    mass("M4.5 3H16a2 2 0 0 1 2 2v2H6v7h4l-3 3H2v-2l.5-.5V5a2 2 0 0 1 2-2Z"),
    mass("M15 9h5a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-7a2 2 0 0 1-2-2v-6Z M14.5 12v6h4.5v-6Z"),
  ]),
  signers: sizes([
    fold("M7 5a2 2 0 0 1 2-2h11a2 2 0 0 1 2 2v9h-2V7H7Z M4.5 9a2 2 0 0 1 2-2H18v2Z"),
    mass("M5 10h11a2 2 0 0 1 2 2v6a3 3 0 0 1-3 3H5a3 3 0 0 1-3-3v-5Z M6 17h7l2-2H8Z"),
  ]),
  approve: sizes([
    mass(docket + stamp),
    line("M8.38 12.62 10.88 15.12 15.88 10.12", "stamp-cover"),
  ], [
    mass(docket +
      " M8.67 11.58a1.13 1.13 0 0 0-1.59 1.59l3.12 3.12a1.13 1.13 0 0 0 1.59 0" +
      "l5.62-5.62a1.13 1.13 0 0 0-1.59-1.59L11 13.91Z"),
    line("M7.88 12.38 11 15.5 16.62 9.88", "stamp-cover"),
  ]),
  "approve-pending": sizes([
    mass(docket + " M12 10.5a2 2 0 1 0 0 4 2 2 0 0 0 0-4Z"),
  ]),
  recovery: sizes([
    mass("M2 3.5 5 6a9.5 9.5 0 0 1 16.5 6.5 9.5 9.5 0 0 1-13 8.75l2.5-2.5A6.5 6.5 0 1 0 7.5 8.5L11 12H2Z"),
    fold("M8.5 21.25a9.5 9.5 0 0 1-4.25-4l2-2a6.5 6.5 0 0 0 4.75 3.5Z"),
    mass("M14.5 9a2.5 2.5 0 0 1 1.25 4.67V17h-2v-1h-1v-2.5A2.5 2.5 0 0 1 14.5 9Z" +
      " M14.5 10.5a.75.75 0 1 0 0 1.5.75.75 0 0 0 0-1.5Z"),
  ]),
  copy: sizes([
    fold("M5 2h10a2 2 0 0 1 2 2v1H9L6 8v9H5a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2Z"),
    mass("M11 7h8a2 2 0 0 1 2 2v10a3 3 0 0 1-3 3h-7a3 3 0 0 1-3-3v-9Z"),
  ]),
  check: sizes([line("M5 12.5 10 17.5 19 7.5", "draw")]),
  activity: sizes([
    mass("M4 4h13l-4 4H2V6a2 2 0 0 1 2-2Z M19.12 4H20a2 2 0 0 1 2 2v2h-6.88Z" +
      " M2 10h9l-4 4H2Z M13.12 10H17v4H9.12Z M2 16h3l-3 3Z M7.12 16H12v4H3.12Z"),
  ]),
  network: sizes([
    mass("M5.5 14a3.5 3.5 0 1 0 3.38 4.41L12 15.29l-1.5-1.5-2.79 2.79A3.5 3.5 0 0 0 5.5 14Z"),
    mass("M18.5 3a3.5 3.5 0 0 0-3.38 4.41L12 10.53l1.5 1.5 2.79-2.79A3.5 3.5 0 1 0 18.5 3Z"),
    mass("M12 10.25a1.75 1.75 0 1 0 0 3.5 1.75 1.75 0 0 0 0-3.5Z", { accent: true }),
  ], [
    mass("M5.5 14a3.5 3.5 0 1 0 3.35 4.5l2.15-2.15-1.5-1.5-1.2 1.2A3.5 3.5 0 0 0 5.5 14Z"),
    mass("M18.5 3a3.5 3.5 0 0 0-3.35 4.5L13 9.65l1.5 1.5 1.2-1.2A3.5 3.5 0 1 0 18.5 3Z"),
    mass("M12 10a2 2 0 1 0 0 4 2 2 0 0 0 0-4Z", { accent: true }),
  ]),
  settings: sizes([
    mass("M2 7h4V4h6l2 2v1h8v2h-8v3H6V9H2Z"),
    mass("M2 16h8v-3h6l2 2v1h4v2h-4v3h-8v-3H2Z"),
  ], [
    mass("M2 6.5h4V3h6l2 2v1.5h8v2.5h-8v3H6V9H2Z"),
    mass("M2 16h8v-3h6l2 2v1h4v2.5h-4V22h-8v-3.5H2Z"),
  ]),
  home: sizes([mass(
    "M2 11 11 2h2l2 2-9 9H2Z M16.5 5.5 22 11v7a3 3 0 0 1-3 3h-4v-6H9v6H5v-4Z",
  )]),
  "chevron-right": sizes([line("M9 5.5 16 12l-7 6.5")]),
  "chevron-down": sizes([line("M5.5 9 12 16l6.5-7")]),
  back: sizes([line("M11 5.5 4.5 12l6.5 6.5M5 12h14")]),
  close: sizes([line("M6 6l12 12M18 6 6 18")]),
  plus: sizes([line("M12 5v14M5 12h14")]),
  minus: sizes([line("M5 12h14")]),
  menu: sizes([mass("M2 6h20v2.5H2Z M2 11h13l-2.5 2.5H2Z M17.12 11H22v2.5h-7.38Z M2 16h20v2.5H2Z")]),
  search: sizes([mass(
    "M10 2a8 8 0 0 1 6.5 12.66l-2.25-2.25a5 5 0 1 0-1.5 1.73l2.17 2.17A8 8 0 1 1 10 2Z" +
    " M16.5 17.5l2-2 3.5 3.5a1.42 1.42 0 0 1-2 2Z",
  )]),
  info: sizes([mass(
    "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Z M10.75 11.5l2.5-2.5v8.5h-2.5Z" +
    " M12 6a1.25 1.25 0 1 0 0 2.5A1.25 1.25 0 0 0 12 6Z",
  )]),
  warning: sizes([mass(
    "M10 4.5a2.25 2.25 0 0 1 4 0l7.5 12.75A2.5 2.5 0 0 1 19.5 21h-15a2.5 2.5 0 0 1-2-3.75Z" +
    " M10.75 10l2.5-2.5v7h-2.5Z M12 16a1.25 1.25 0 1 0 0 2.5 1.25 1.25 0 0 0 0-2.5Z",
  )]),
  external: sizes([
    mass("M6 4h4v3H6v11h11v-4h3v4a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3Z"),
    mass("M13 3h8v8l-3-3-7 7-2-2 7-7Z"),
  ]),
  refresh: sizes([
    mass("M3 12.5A9 9 0 0 1 18.5 6L22 2.5v8h-8l2.5-2.5a6 6 0 0 0-10 1Z"),
    mass("M21 11.5A9 9 0 0 1 5.5 18L2 21.5v-8h8L7.5 16a6 6 0 0 0 10-1Z"),
  ]),
  download: sizes([
    mass("M10 2.5h4v7h5l-7 7.5-7-7.5h5Z"),
    mass("M3 18h10l-3 3H5a2 2 0 0 1-2-2Z M15.12 18H21v1a2 2 0 0 1-2 2h-6.88Z"),
  ]),
  qr: sizes([mass(qrFinders + " M14 14h5l-5 5Z M21 14v7h-7Z")], [
    mass("M3 3h7v7H3Zm2 2v3h3V5Z M14 3h7v7h-7Zm2 2v3h3V5Z" +
      " M3 14h7v7H3Zm2 2v3h3v-3Z M14 14h5l-5 5Z M21 14.5V21h-6.5Z"),
  ]),
  eye: sizes([mass(eye +
    " M12 8a4 4 0 1 0 3.83 5.15L13.5 10.82l1.5-1.5A4 4 0 0 0 12 8Z")]),
  "eye-off": sizes([mass(
    "M3 19.5 19.5 3 21 4.5l-3 3a24 24 0 0 1 4 4.5c-2.5 4-6 6.5-10 6.5-1.5 0-3-.5-4.5-1L4.5 21Z" +
    " M14.5 11 11 14.5a2.5 2.5 0 0 0 3.5-3.5Z" +
    " M2 12c2.5-4 6-6.5 10-6.5 1 0 2 .12 3 .5l-2.75 2.75A3.25 3.25 0 0 0 8.75 12L5.5 15.25Z",
  )]),
  bell: sizes([
    mass("M12 2a6 6 0 0 1 6 6v4l3 4v2H3v-2l3-4V9l3-3V3a6 6 0 0 1 3-1Z"),
    mass("M9 19.5h6a3 3 0 0 1-6 0Z"),
  ]),
  "address-book": sizes([mass(
    "M7 2h10a3 3 0 0 1 3 3v2h2v3h-2v4h2v3h-2v2a3 3 0 0 1-3 3H4V5Z" +
    " M12 6a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5Z M7.5 17.5h9a4.5 4.5 0 0 0-9 0Z",
  )]),
  key: sizes([mass(
    "M15 2a7 7 0 1 1-1.5 13.84L11 18H8.5v2H6v2H2v-4l7.25-7.25A7 7 0 0 1 15 2Z" +
    " M15 6l-2.5 2.5 2.5 2.5 2.5-2.5Z",
  )]),
  clock: sizes([mass(
    "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Z M11 6.5v6l4 4 1.5-1.5-3.5-3.5v-5Z",
  )]),
  more: sizes([mass(
    "M5 10a2 2 0 1 0 0 4 2 2 0 0 0 0-4Z M12 10a2 2 0 1 0 0 4 2 2 0 0 0 0-4Z" +
    " M19 10a2 2 0 1 0 0 4 2 2 0 0 0 0-4Z",
  )]),
};

for (const entry of Object.values(paths)) {
  for (const drawing of Object.values(entry)) {
    drawing.forEach(Object.freeze);
    Object.freeze(drawing);
  }
  Object.freeze(entry);
}

export const ICON_PATHS = Object.freeze(paths);
