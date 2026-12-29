// The transfer path is independent of the encryption key and scoped to a single direction.
export async function pipePath(key, gid, role) {
  const utf8 = new TextEncoder();
  const mac = await crypto.subtle.importKey("raw", utf8.encode(key),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const bytes = await crypto.subtle.sign("HMAC", mac, utf8.encode("zigs/setup-pipe/v1/" + gid + "/" + role));
  return [...new Uint8Array(bytes)].map(b => b.toString(16).padStart(2, "0")).join("");
}

export function transferViaTor(request, signal) {
  return new Promise((resolve, reject) => {
    const frame = document.createElement("iframe"), channel = new MessageChannel();
    frame.hidden = true;
    frame.setAttribute("sandbox", "allow-scripts");
    frame.referrerPolicy = "no-referrer";
    function stop(error, result) {
      clearTimeout(timer);
      signal.removeEventListener("abort", cancel);
      channel.port1.close();
      frame.remove();
      if (error) reject(error); else resolve(result);
    }
    const cancel = () => stop(new Error("Transfer cancelled."));
    const timer = setTimeout(() => stop(new Error("Transfer timed out. Retry or exchange a file.")), 125000);
    if (signal.aborted) { cancel(); return; }
    signal.addEventListener("abort", cancel, { once: true });
    channel.port1.onmessage = ({ data }) => {
      if (data?.ok) stop(null, data.packet);
      else stop(new Error("The Tor transfer did not finish. Retry or exchange a file."));
    };
    frame.onload = () => frame.contentWindow.postMessage(request, "*", [channel.port2]);
    frame.src = "/openglass-dist/file-pipe.html";
    document.body.append(frame);
  });
}
