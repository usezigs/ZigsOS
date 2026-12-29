#!/usr/bin/env python3
"""Report hashes and static memory use for an already-built Ledger Flex image."""

import argparse
import hashlib
import json
from pathlib import Path
import re
import subprocess


# The Flex linker script in the pinned Ledger Secure SDK defines these regions.
FLASH_START = 0xC0DE0000
FLASH_BYTES = 400 * 1024
RAM_BYTES = 36 * 1024
HEX_SECTION = re.compile(r"^\s*\d+\s+\S+\s+([\da-fA-F]+)\s+([\da-fA-F]+)\s", re.MULTILINE)
ELF_SECTION = re.compile(r"^(\.\S+)\s+(\d+)\s+\d+\s*$", re.MULTILINE)


def read_tool(tool, options, artifact):
    result = subprocess.run([tool, *options, str(artifact)], capture_output=True, text=True)
    if result.returncode:
        raise ValueError(f"{tool} could not read {artifact.name}.")
    return result.stdout


def flash_coverage(hex_file):
    text = read_tool("arm-none-eabi-objdump", ["-h", "-b", "ihex"], hex_file)
    regions = sorted((int(start, 16), int(start, 16) + int(size, 16))
                     for size, start in HEX_SECTION.findall(text) if int(size, 16))
    if not regions:
        raise ValueError("The Flex HEX contains no data sections.")
    if any(not FLASH_START <= start < end <= FLASH_START + FLASH_BYTES for start, end in regions):
        raise ValueError("The HEX contains data outside the Flex app flash region.")
    if any(current[1] > following[0] for current, following in zip(regions, regions[1:])):
        raise ValueError("The HEX contains overlapping data sections.")
    span = regions[-1][1] - FLASH_START
    return {"data_bytes": sum(end - start for start, end in regions),
            "span_from_origin_bytes": span, "region_bytes": FLASH_BYTES,
            "bytes_after_image": FLASH_BYTES - span}


def ram_sections(elf):
    text = read_tool("arm-none-eabi-size", ["--format=sysv"], elf)
    sizes = {name: int(size) for name, size in ELF_SECTION.findall(text)}
    if ".bss" not in sizes:
        raise ValueError("The Flex ELF has no .bss reservation to report.")
    return {"bss_bytes": sizes[".bss"], "initialized_data_bytes": sizes.get(".data", 0),
            "region_bytes": RAM_BYTES}


def report(directory):
    elf, hex_file = directory / "zigs-ledger", directory / "zigs-ledger.hex"
    app_hash = (directory / "zigs-ledger.sha256").read_text(encoding="ascii").strip().lower()
    if not re.fullmatch(r"[\da-f]{64}", app_hash):
        raise ValueError("The packager hash must contain exactly 64 hexadecimal characters.")
    return {"app_full_hash": app_hash, "elf_sha256": hashlib.sha256(elf.read_bytes()).hexdigest(),
            "hex_sha256": hashlib.sha256(hex_file.read_bytes()).hexdigest(),
            "flash": flash_coverage(hex_file), "elf_ram_sections": ram_sections(elf)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", nargs="?", type=Path,
                        default=Path(__file__).parent / "target/flex/release")
    args = parser.parse_args()
    try:
        evidence = report(args.directory)
    except OSError as error:
        name = Path(error.filename).name if error.filename else "build file"
        parser.exit(1, f"Unable to open {name}. Check the build directory and Arm toolchain.\n")
    except UnicodeError:
        parser.exit(1, "A build report input could not be decoded.\n")
    except ValueError as error:
        parser.exit(1, f"{error}\n")
    print(json.dumps(evidence, indent=2, sort_keys=True))


if __name__ == "__main__":
    main()
