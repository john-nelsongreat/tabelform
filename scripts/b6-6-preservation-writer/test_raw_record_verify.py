from __future__ import annotations

import unittest

from raw_record_verify import remove_cell


class RemoveCellTests(unittest.TestCase):
    def test_removes_single_quoted_target_and_preserves_other_cells(self) -> None:
        xml = (
            b"<worksheet><sheetData><row r='2'>"
            b"<c s='1' r='B2'/><c r='C2'><v>7</v></c>"
            b"</row></sheetData></worksheet>"
        )
        expected = (
            b"<worksheet><sheetData><row r='2'>"
            b"<c r='C2'><v>7</v></c>"
            b"</row></sheetData></worksheet>"
        )
        self.assertEqual(remove_cell(xml, "B2"), expected)

    def test_removes_double_quoted_target_and_preserves_other_cells(self) -> None:
        xml = (
            b'<worksheet><sheetData><row r="2">'
            b'<c r="B2" s="1"/><c r="C2"><v>7</v></c>'
            b"</row></sheetData></worksheet>"
        )
        expected = (
            b'<worksheet><sheetData><row r="2">'
            b'<c r="C2"><v>7</v></c>'
            b"</row></sheetData></worksheet>"
        )
        self.assertEqual(remove_cell(xml, "B2"), expected)

    def test_refuses_when_target_is_absent(self) -> None:
        with self.assertRaisesRegex(ValueError, "cell B2 not found"):
            remove_cell(b'<worksheet><c r="C2"/></worksheet>', "B2")


if __name__ == "__main__":
    unittest.main()
