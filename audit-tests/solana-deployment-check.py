"""Read-only public deployment checks; never records authority account identifiers.

Run: python3 audit-tests/solana-deployment-check.py --live
Uses only program IDs already committed in this repository. No keys or RPC credentials.
"""
import argparse
import base64
import hashlib
import json
from pathlib import Path
import re
import struct
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
LOADER = "BPFLoaderUpgradeab1e11111111111111111111111"
ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"


def base58(data):
    n = int.from_bytes(data, "big")
    out = ""
    while n:
        n, digit = divmod(n, 58)
        out = ALPHABET[digit] + out
    return "1" * (len(data) - len(data.lstrip(b"\0"))) + out


def elf_length(data):
    """Find the ELF64 file extent; account allocation padding is not executable bytes."""
    if len(data) < 64 or data[:6] != b"\x7fELF\x02\x01":
        raise ValueError("Expected a little-endian ELF64 program")
    phoff, shoff = struct.unpack_from("<QQ", data, 32)
    ehsize, phsize, phnum, shsize, shnum = struct.unpack_from("<HHHHH", data, 52)
    if ehsize != 64 or (phnum and phsize != 56) or (shnum and shsize != 64):
        raise ValueError("Unexpected ELF table layout")
    end = max(ehsize, phoff + phsize * phnum, shoff + shsize * shnum)
    if end > len(data):
        raise ValueError("Truncated ELF tables")
    for i in range(phnum):
        at = phoff + i * phsize
        offset = struct.unpack_from("<Q", data, at + 8)[0]
        size = struct.unpack_from("<Q", data, at + 32)[0]
        end = max(end, offset + size)
    for i in range(shnum):
        at = shoff + i * shsize
        kind = struct.unpack_from("<I", data, at + 4)[0]
        offset, size = struct.unpack_from("<QQ", data, at + 24)
        if kind != 8:  # SHT_NOBITS has no bytes in the file.
            end = max(end, offset + size)
    if end > len(data) or any(data[end:]):
        raise ValueError("Truncated ELF or nonzero unaccounted program bytes")
    return end


def rpc(endpoint, method, params=None):
    payload = json.dumps({"jsonrpc": "2.0", "id": 1, "method": method,
                          "params": params or []}).encode()
    request = Request(endpoint, data=payload, headers={"content-type": "application/json"})
    with urlopen(request, timeout=25) as response:
        raw = response.read((8 << 20) + 1)
    if len(raw) > 8 << 20:
        raise ValueError("RPC response exceeded the audit limit")
    answer = json.loads(raw)
    if "error" in answer:
        raise ValueError("Public RPC refused the read")
    return answer["result"]


def account_bytes(account, executable):
    if not account or account["owner"] != LOADER or account["executable"] != executable:
        raise ValueError("Unexpected account owner, executable flag, or missing account")
    data, encoding = account["data"]
    if encoding != "base64":
        raise ValueError("Unexpected account encoding")
    return base64.b64decode(data, validate=True)


def check(cluster, endpoint, elf_dir=None):
    rig = (ROOT / "sol-program/svm-tests/src/lib.rs").read_text()
    field = lambda name: re.search(r"pub const " + name + r': Pubkey =\s*Pubkey::from_str_const\("([^\"]+)"\)', rig)[1]
    program = field("PROGRAM_ID" if cluster == "devnet" else "MAINNET_PROGRAM_ID")
    genesis = field("DEVNET_GENESIS" if cluster == "devnet" else "MAINNET_GENESIS")
    if rpc(endpoint, "getGenesisHash") != genesis:
        raise ValueError("RPC genesis did not match the intended cluster")
    programs = rpc(endpoint, "getMultipleAccounts", [[program, field("POOL_ID")],
                    {"encoding": "base64", "commitment": "finalized"}])
    pointers = []
    for account in programs["value"]:
        data = account_bytes(account, True)
        if len(data) != 36 or struct.unpack_from("<I", data)[0] != 2:
            raise ValueError("Unexpected loader-v3 Program layout")
        pointers.append(base58(data[4:]))
    results = rpc(endpoint, "getMultipleAccounts", [pointers, {"encoding": "base64",
                  "commitment": "finalized", "minContextSlot": programs["context"]["slot"]}])
    view = (ROOT / "web/sol/view.js").read_text()
    expected_authorities = [re.search(r'const ZIGS_KEY = "([^\"]+)"', view)[1],
                            re.search(cluster + r': "([^\"]+)"', view[view.index("const POOL_KEY"):])[1]]
    build = (ROOT / "sol-program/build.sh").read_text()
    prefix = "EXPECTED_" if cluster == "devnet" else "EXPECTED_MAINNET_"
    pins = re.findall(r"^" + prefix + r"(?:DARWIN|LINUX)=([a-f0-9]{64})$", build, re.M)
    out = []
    for index, account in enumerate(results["value"]):
        data = account_bytes(account, False)
        if len(data) < 45 or struct.unpack_from("<I", data)[0] != 3 or data[12] not in [0, 1]:
            raise ValueError("Unexpected loader-v3 ProgramData layout")
        code = data[45:]
        length = elf_length(code)
        digest = hashlib.sha256(code[:length]).hexdigest()
        enabled = data[12] == 1
        if elf_dir:
            # Save executable bytes only, excluding ProgramData authority metadata.
            if b"/Users/" in code[:length] or str(Path.home()).encode() in code[:length]:
                raise ValueError("Program binary requires a privacy review before saving")
            elf_dir.mkdir(parents=True, exist_ok=True)
            (elf_dir / f"{cluster}-{'approvals' if index == 0 else 'pool'}.so").write_bytes(code[:length])
        out.append({"component": "approvals" if index == 0 else "pool",
                    "executableAccountValidated": True, "elfBytes": length,
                    "sha256": digest, "zeroPaddingBytes": len(code) - length,
                    "deploymentSlot": struct.unpack_from("<Q", data, 4)[0],
                    "upgradeAuthorityEnabled": enabled,
                    "authorityMatchesStaticUiValue": enabled and base58(data[13:45]) == expected_authorities[index],
                    "matchesCommittedBuildHash": digest in pins if index == 0 else None,
                    "sourceEquivalence": "requires independent reproducible-build evidence"})
    return {"cluster": cluster, "status": "read completed", "finalizedContextSlot": results["context"]["slot"],
            "programs": out, "authorityIdentifiersRecorded": False}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--live", action="store_true", help="Perform public read-only RPC requests")
    parser.add_argument("--output", type=Path)
    parser.add_argument("--elf-dir", type=Path, help="Save public executable bytes, excluding authority metadata")
    args = parser.parse_args()
    if not args.live:
        parser.error("Explicit --live is required; this script does not submit transactions")
    results = []
    for cluster, endpoint in [("devnet", "https://api.devnet.solana.com"),
                              ("mainnet", "https://api.mainnet-beta.solana.com")]:
        try:
            row = check(cluster, endpoint, args.elf_dir)
        except Exception as error:
            # Provider error text can contain account identifiers; never record it.
            row = {"cluster": cluster, "status": "unverified", "reason": type(error).__name__}
        results.append(row)
        print(json.dumps(row), flush=True)
    if args.output:
        args.output.write_text(json.dumps(results, indent=2) + "\n")
    return 0 if all(r["status"] == "read completed" and r["programs"][0]["matchesCommittedBuildHash"] for r in results) else 1


if __name__ == "__main__":
    raise SystemExit(main())
