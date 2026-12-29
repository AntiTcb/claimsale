import type { Table } from "@claimsale/core";
import { strToU8, zipSync } from "fflate";

/**
 * A minimal XLSX writer for the export tables (PLAN §3c.2): one sheet of text cells. Every cell
 * is an inline string, which a spreadsheet never evaluates, and the cells are already
 * formula-escaped, so the file imports exactly like the CSV does.
 */

export const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const PACKAGE = "http://schemas.openxmlformats.org/package/2006";
const OFFICE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const SHEET = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const MAIN = "application/vnd.openxmlformats-officedocument.spreadsheetml";

/** Characters XML 1.0 can't hold at all, not even escaped (lone surrogates included). */
const INVALID_XML = /[^\t\n\r\u{20}-\u{D7FF}\u{E000}-\u{FFFD}\u{10000}-\u{10FFFF}]/gu;
/** Excel refuses a file with a longer cell. */
const MAX_CELL = 32_767;

const escapeXml = (value: string) =>
	value
		.slice(0, MAX_CELL)
		.replace(INVALID_XML, "")
		.replaceAll("&", "&amp;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;")
		.replaceAll("\r", "&#13;");

/** 0 → A, 25 → Z, 26 → AA. */
export function columnName(index: number): string {
	let name = "";
	for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26))
		name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
	return name;
}

const rowXml = (cells: readonly string[], row: number) =>
	`<row r="${row}">${cells
		.map((cell, c) =>
			cell === ""
				? ""
				: `<c r="${columnName(c)}${row}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(cell)}</t></is></c>`,
		)
		.join("")}</row>`;

export function encodeXlsx(table: Table): Uint8Array {
	const rows = [table.headers, ...table.rows].map((cells, i) => rowXml(cells, i + 1)).join("");
	return zipSync({
		"[Content_Types].xml": strToU8(
			`${HEAD}<Types xmlns="${PACKAGE}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${MAIN}.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="${MAIN}.worksheet+xml"/></Types>`,
		),
		"_rels/.rels": strToU8(
			`${HEAD}<Relationships xmlns="${PACKAGE}/relationships"><Relationship Id="rId1" Type="${OFFICE}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
		),
		"xl/workbook.xml": strToU8(
			`${HEAD}<workbook xmlns="${SHEET}" xmlns:r="${OFFICE}"><sheets><sheet name="Export" sheetId="1" r:id="rId1"/></sheets></workbook>`,
		),
		"xl/_rels/workbook.xml.rels": strToU8(
			`${HEAD}<Relationships xmlns="${PACKAGE}/relationships"><Relationship Id="rId1" Type="${OFFICE}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
		),
		"xl/worksheets/sheet1.xml": strToU8(
			`${HEAD}<worksheet xmlns="${SHEET}"><sheetData>${rows}</sheetData></worksheet>`,
		),
	});
}
