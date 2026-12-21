from __future__ import annotations

import unittest

from raw_record_verify import (
    remove_cell,
    remove_cell_if_present,
    resolve_entry_name,
    row_present,
    self_closing_sheet_data_tag,
    self_closing_row_tag,
)


class SelfClosingRowTests(unittest.TestCase):
    def test_replaced_empty_row_can_be_restored_byte_for_byte(self) -> None:
        source = (
            b'<worksheet><dimension ref="A1"/><sheetData>'
            b'<row r="1" spans="1:1"/></sheetData></worksheet>'
        )
        output = (
            b'<worksheet><dimension ref="A1"/><sheetData>'
            b'<row r="1" spans="1:1"><c r="A1"/></row></sheetData></worksheet>'
        )
        original_tag = self_closing_row_tag(source, "A1")
        self.assertEqual(original_tag, b'<row r="1" spans="1:1"/>')
        result, found = remove_cell_if_present(
            output,
            "A1",
            restore_empty_row_tag=original_tag,
        )
        self.assertTrue(found)
        self.assertEqual(result, source)


class SelfClosingSheetDataTests(unittest.TestCase):
    def test_created_row_can_be_removed_and_original_empty_tag_restored(self) -> None:
        source = b'<worksheet><dimension ref="A1"/><sheetData /></worksheet>'
        output = (
            b'<worksheet><dimension ref="A1"/><sheetData>'
            b'<row r="1"><c r="A1"/></row></sheetData></worksheet>'
        )
        original_tag = self_closing_sheet_data_tag(source)
        self.assertEqual(original_tag, b"<sheetData />")
        result, found = remove_cell_if_present(
            output,
            "A1",
            remove_empty_row=True,
            restore_empty_sheet_data=original_tag,
        )
        self.assertTrue(found)
        self.assertEqual(result, source)

    def test_non_self_closing_sheet_data_has_no_restore_tag(self) -> None:
        source = b"<worksheet><sheetData></sheetData></worksheet>"
        self.assertIsNone(self_closing_sheet_data_tag(source))


class ResolveEntryNameTests(unittest.TestCase):
    def test_resolves_case_preserved_part_name(self) -> None:
        entries = [{"name": "xl/worksheets/Sheet1.xml"}]
        self.assertEqual(
            resolve_entry_name(entries, "xl/worksheets/sheet1.xml"),
            "xl/worksheets/Sheet1.xml",
        )

    def test_rejects_ambiguous_case_insensitive_part_names(self) -> None:
        entries = [
            {"name": "xl/worksheets/Sheet1.xml"},
            {"name": "xl/worksheets/sheet1.xml"},
        ]
        self.assertIsNone(resolve_entry_name(entries, "XL/WORKSHEETS/SHEET1.XML"))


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

    def test_missing_target_is_reported_without_changing_source_xml(self) -> None:
        xml = b'<worksheet><sheetData><row r="2"><c r="C2"/></row></sheetData></worksheet>'
        result, found = remove_cell_if_present(xml, "B2")
        self.assertFalse(found)
        self.assertEqual(result, xml)

    def test_inserted_missing_row_can_be_removed_for_outside_cell_comparison(self) -> None:
        source = (
            b'<worksheet><sheetData><row r="1"><c r="A1"/></row>'
            b'<row r="2"><c r="A2"/></row><row r="4"><c r="A4"/></row>'
            b'</sheetData></worksheet>'
        )
        output = (
            b'<worksheet><sheetData><row r="1"><c r="A1"/></row>'
            b'<row r="2"><c r="A2"/></row><row r="3"><c r="C3"/></row>'
            b'<row r="4"><c r="A4"/></row></sheetData></worksheet>'
        )
        self.assertFalse(row_present(source, "C3"))
        self.assertTrue(row_present(output, "C3"))
        result, found = remove_cell_if_present(
            output, "C3", remove_empty_row=not row_present(source, "C3")
        )
        self.assertTrue(found)
        self.assertEqual(result, source)

    def preserves_a_preexisting_empty_row_when_removing_an_inserted_cell(self) -> None:
        source = b'<worksheet><sheetData><row r="3"></row></sheetData></worksheet>'
        output = b'<worksheet><sheetData><row r="3"><c r="C3"/></row></sheetData></worksheet>'
        result, found = remove_cell_if_present(
            output, "C3", remove_empty_row=not row_present(source, "C3")
        )
        self.assertTrue(found)
        self.assertEqual(result, source)

    def test_inserted_target_can_be_removed_for_outside_cell_comparison(self) -> None:
        source = b'<worksheet><sheetData><row r="2"><c r="C2"/></row></sheetData></worksheet>'
        output = b'<worksheet><sheetData><row r="2"><c r="B2"/><c r="C2"/></row></sheetData></worksheet>'
        result, found = remove_cell_if_present(output, "B2")
        self.assertTrue(found)
        self.assertEqual(result, source)


if __name__ == "__main__":
    unittest.main()
