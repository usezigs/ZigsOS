import Foundation
import CryptoKit
import Security

/// Separate relay credential and exact-payload authorization; never sends a decryption key.
enum RelayWriteAuth {
    private static let domain = "Zigs_RelayWrite_v1"
    private static func hex(_ data: some Sequence<UInt8>) -> String {
        data.map { String(format: "%02x", $0) }.joined()
    }
    private static func bytes(_ text: String) throws -> Data {
        guard text.range(of: "^[a-f0-9]{64}$", options: .regularExpression) != nil else {
            throw ZigsError("Invalid relay write credential.")
        }
        return Data(stride(from: 0, to: 64, by: 2).map { offset in
            let start = text.index(text.startIndex, offsetBy: offset)
            return UInt8(text[start..<text.index(start, offsetBy: 2)], radix: 16)!
        })
    }
    static func key(_ secret: String) throws -> String {
        let base = secret.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        guard secret.count == 43, let raw = Data(base64Encoded: base + "="), raw.count == 32 else {
            throw ZigsError("Invalid wallet secret.")
        }
        let derived = HKDF<SHA256>.deriveKey(inputKeyMaterial: SymmetricKey(data: raw),
            salt: Data(), info: Data(domain.utf8), outputByteCount: 32)
        return derived.withUnsafeBytes { hex($0) }
    }
    static func namespace(_ writeKey: String) throws -> String {
        let digest = SHA256.hash(data: Data(domain.utf8) + (try bytes(writeKey)))
        return String(hex(digest).prefix(20))
    }
    static func signed(_ command: [String: Any], gid: String, writeKey: String,
                       now: Date = Date()) throws -> [String: Any] {
        guard gid.range(of: "^[a-f0-9]{20}$", options: .regularExpression) != nil,
              JSONSerialization.isValidJSONObject(command) else { throw ZigsError("Invalid relay command.") }
        let raw = try JSONSerialization.data(withJSONObject: command, options: [.withoutEscapingSlashes])
        guard raw.count <= 280000 else { throw ZigsError("Relay command is too large.") }
        var random = [UInt8](repeating: 0, count: 32)
        guard SecRandomCopyBytes(kSecRandomDefault, random.count, &random) == errSecSuccess else {
            throw ZigsError("Could not authorize the relay change.")
        }
        let id = hex(random), expires = Int(now.timeIntervalSince1970) + 60
        let body = String(decoding: raw, as: UTF8.self)
        let payload = Data("\(domain)\n\(gid)\n\(expires)\n\(id)\n\(body)".utf8)
        let mac = HMAC<SHA256>.authenticationCode(for: payload, using: SymmetricKey(data: try bytes(writeKey)))
        return ["op": "authorized", "v": 1, "body": body, "expires": expires, "id": id, "mac": hex(mac)]
    }
}
