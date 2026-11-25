"""Run the two-browser Solana payment test against a disposable, loopback-only validator."""
import argparse
import contextlib
import hashlib
import io
import json
import os
from pathlib import Path
import socket
import subprocess
import tarfile
import tempfile
import time
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
RELEASE = "https://github.com/helius-labs/zolana/releases/download/cli-v0.10.0/"
SNAPSHOT = "accounts-cli-v0.10.0.tar.gz"
DIGEST = "a9415431f0f6b05948d146f0ed1f3d967a11678851bbb5b3d5939d2f5ac42312"


def accounts(folder):
    with urlopen(RELEASE + SNAPSHOT, timeout=60) as response:
        archive = response.read(4 << 20)
    if hashlib.sha256(archive).hexdigest() != DIGEST:
        raise RuntimeError("The released test accounts failed their checksum.")
    folder.mkdir()
    with tarfile.open(fileobj=io.BytesIO(archive)) as bundle:
        for entry in bundle:
            if entry.isfile() and entry.name.endswith(".json"):
                data = bundle.extractfile(entry).read()
                (folder / Path(entry.name).name).write_bytes(data)


@contextlib.contextmanager
def service(args, cwd, port, method, params=None):
    with open(cwd / f"{port}.log", "wb") as log:
        process = subprocess.Popen(args, cwd=cwd, stdout=log, stderr=log)
        try:
            body = json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params or []}).encode()
            request = Request(f"http://127.0.0.1:{port}", data=body,
                              headers={"Content-Type": "application/json"})
            for _ in range(80):
                if process.poll() is not None:
                    raise RuntimeError(f"The test service on port {port} stopped.")
                try:
                    with urlopen(request, timeout=2) as response:
                        if json.load(response).get("result") is not None:
                            break
                except OSError:
                    pass
                time.sleep(0.5)
            else:
                raise RuntimeError(f"The test service on port {port} did not respond.")
            yield
        finally:
            process.terminate()
            try:
                process.wait(timeout=8)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--outage", action="store_true", help="check a lost execution reply and peer receipt")
    args = parser.parse_args()
    for port in [19799, 19800, 19784]:
        with socket.socket() as check:
            check.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            check.bind(("127.0.0.1", port))
    cli = os.environ.get("ZOLANA_CLI_BIN", "zolana")
    release = subprocess.check_output([cli, "dev", "artifacts"], text=True)
    bins = dict(line.split("=", 1) for line in release.splitlines() if "=" in line)
    with tempfile.TemporaryDirectory(prefix="wallet-solana-") as directory:
        cwd = Path(directory)
        accounts(cwd / "accounts")
        validator = [bins["SURFPOOL_BIN"], "start", "--network", "mainnet", "--no-deploy",
                     "--no-studio", "--no-tui", "--host", "127.0.0.1", "--port", "19799",
                     "--ws-port", "19800", "--account-dir", str(cwd / "accounts")]
        indexer = [bins["ZOLANA_PHOTON_BIN"], "--port", "19784", "--rpc-url",
                   "http://127.0.0.1:19799", "--start-slot", "latest"]
        with service(validator, cwd, 19799, "getGenesisHash"), \
                service(indexer, cwd, 19784, "getEncryptedUtxosByTags",
                        {"tags": ["11111111111111111111111111111111"], "limit": 1}):
            browser = ["node", "solspike/harness/file-wallet.spec.mjs", "--sol-fork"]
            if args.outage:
                browser.append("--solana-outage")
            subprocess.run(browser, cwd=ROOT, check=True)


if __name__ == "__main__":
    main()
