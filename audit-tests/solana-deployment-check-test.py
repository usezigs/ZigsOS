"""Offline parser regressions for the deployment verifier. Uses synthetic ELF bytes."""
import base64
import importlib.util
from pathlib import Path
import struct
import unittest

spec = importlib.util.spec_from_file_location("deployment", Path(__file__).with_name("solana-deployment-check.py"))
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


def header():
    data = bytearray(64)
    data[:6] = b"\x7fELF\x02\x01"
    struct.pack_into("<H", data, 52, 64)
    return data


class DeploymentParserTests(unittest.TestCase):
    def test_padding_excluded(self):
        self.assertEqual(module.elf_length(header() + bytes(128)), 64)

    def test_nonzero_trailing_bytes_refused(self):
        with self.assertRaises(ValueError):
            module.elf_length(header() + b"\x01")

    def test_truncated_tables_refused(self):
        data = header()
        struct.pack_into("<Q", data, 40, 64)
        struct.pack_into("<HH", data, 58, 64, 1)
        with self.assertRaises(ValueError):
            module.elf_length(data)

    def test_program_segment_extent(self):
        data = header() + bytearray(64)
        struct.pack_into("<Q", data, 32, 64)
        struct.pack_into("<HH", data, 54, 56, 1)
        struct.pack_into("<Q", data, 72, 120)
        struct.pack_into("<Q", data, 96, 8)
        self.assertEqual(module.elf_length(data), 128)

    def test_wrong_loader_or_executable_refused(self):
        account = {"owner": module.LOADER, "executable": True,
                   "data": [base64.b64encode(header()).decode(), "base64"]}
        self.assertEqual(len(module.account_bytes(account, True)), 64)
        for changed in [None, {**account, "owner": "synthetic-other-owner"}, {**account, "executable": False}]:
            with self.assertRaises(ValueError):
                module.account_bytes(changed, True)

    def test_base58_leading_zeroes(self):
        self.assertEqual(module.base58(bytes(32)), "1" * 32)
        self.assertEqual(module.base58(b"\0\x01"), "12")


if __name__ == "__main__":
    unittest.main()
