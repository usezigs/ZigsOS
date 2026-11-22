// Compile the real native credential helper and Store; cross-check its payload in Node WebCrypto.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, copyFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { relayWriteKey, relayNamespace, verifiedRelayCommand } from "../web/relay-write-auth.js";
import { disposableRelay } from "./disposable-relay.mjs";

const folder = mkdtempSync(join(tmpdir(), "native-relay-check-"));
let relay;
try {
  if (process.argv.includes("--relay")) relay = await disposableRelay();
  for (const name of ["RelayWriteAuth.swift", "Store.swift"]) copyFileSync(
    new URL("../ios/Zigs/" + name, import.meta.url), join(folder, name));
  writeFileSync(join(folder, "main.swift"), `
import Foundation
typealias Doc = [String: Any]
struct ZigsError: Error { let message: String; init(_ value: String) { message = value } }
enum Engine {
  static func parse(_ text: String) throws -> Any { try JSONSerialization.jsonObject(with: Data(text.utf8), options: [.fragmentsAllowed]) }
  static func json(_ value: Any) -> String { String(decoding: try! JSONSerialization.data(withJSONObject: value, options: [.fragmentsAllowed]), as: UTF8.self) }
}
extension Dictionary where Key == String, Value == Any {
  func str(_ name: String) -> String? { self[name] as? String }
  func int(_ name: String) -> Int? { self[name] as? Int }
  func doc(_ name: String) -> Doc? { self[name] as? Doc }
}
func has(_ value: Any?) -> Bool { (value as? Bool) == true }
let secret = Data(repeating: 7, count: 32).base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
let key = try RelayWriteAuth.key(secret)
let gid = try RelayWriteAuth.namespace(key)
let command: Doc = ["op": "set", "path": "groups/" + gid + "/meta/wallet", "revision": 0, "data": ["synthetic": "unicode €"]]
let signed = try RelayWriteAuth.signed(command, gid: gid, writeKey: key, now: Date(timeIntervalSince1970: 1800000000))
let result: Doc = ["key": key, "gid": gid, "envelope": signed]
if CommandLine.arguments.count > 1 {
  Task { @MainActor in
    do {
      let store = Store()
      store.writeSecret = { _ in secret }
      store.connect(server: URL(string: CommandLine.arguments[1])!, password: "")
      store.join(gid)
      let path = "groups/" + gid + "/meta/native"
      try await store.set(path, ["synthetic": true])
      try await store.update(path, ["updated": true])
      print(Engine.json(result)); exit(0)
    } catch { print("native relay exchange failed"); exit(1) }
  }
  RunLoop.main.run()
} else { print(Engine.json(result)) }
`);
  execFileSync("swiftc", ["-swift-version", "5", "-module-cache-path", join(folder, "cache"),
    join(folder, "RelayWriteAuth.swift"), join(folder, "Store.swift"), join(folder, "main.swift"), "-o", join(folder, "check")],
  { encoding: "utf8", timeout: 120000, stdio: ["ignore", "pipe", "pipe"] });
  const result = JSON.parse(execFileSync(join(folder, "check"), relay ? [relay.origin] : [],
    { encoding: "utf8", timeout: 30000 }));
  const key = await relayWriteKey(Buffer.alloc(32, 7).toString("base64url"));
  assert.equal(result.key, key);
  assert.equal(result.gid, await relayNamespace(key));
  const command = await verifiedRelayCommand(key, result.gid, result.envelope, 1800000000000);
  assert.equal(command.data.synthetic, "unicode €");
  assert.equal(command.revision, 0);
  if (relay) {
    const response = await fetch(`${relay.origin}/api/tor-wallet/group/${result.gid}`, { headers: { "x-zigs-wallet": "1" } });
    const snapshot = await response.json(), path = `groups/${result.gid}/meta/native`;
    assert.equal(snapshot.versions[path], 2);
    assert.deepEqual(snapshot.docs.find(doc => doc.path === path).data, { synthetic: true, updated: true });
  }
  console.log("native-relay-auth: real native Store compiled; HKDF, namespace and exact-payload HMAC matched Node WebCrypto");
  if (relay) console.log("Native Store registered, wrote and updated a real disposable relay namespace");
} finally { if (relay) await relay.stop(); rmSync(folder, { recursive: true, force: true }); }
