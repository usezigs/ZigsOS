import { readFile } from "node:fs/promises";

// tor-js 0.4.4 passes a ReadableStream even for HTTP responses that prohibit a body.
// Patch the WASM binding in the bundle so the browser receives the original status and headers.
const responseBinding = /(__wbg_new_with_opt_readable_stream_and_init_[a-f0-9]+: function\(\) \{\s*return handleError\(function\(arg0, arg1\) \{\s*)const ret = new Response\(arg0, arg1\);/g;

export function patchTorResponse(source) {
  if ([...source.matchAll(responseBinding)].length !== 1) {
    throw new Error("Unexpected tor-js Response binding. Recheck the bodyless response fix.");
  }
  return source.replace(responseBinding, (_, prefix) => prefix + `if ([204, 205, 304].includes(arg1?.status)) {
          void arg0?.cancel().catch(() => {});
          arg0 = null;
        }
        const ret = new Response(arg0, arg1);`);
}

export const torBodylessResponses = {
  name: "tor-bodyless-responses",
  setup(build) {
    build.onLoad({ filter: /[/\\]tor-js[/\\]dist[/\\]entryPoints[/\\]wasm-base64[/\\]index\.js$/ },
      async ({ path }) => ({ contents: patchTorResponse(await readFile(path, "utf8")), loader: "js" }));
  },
};
