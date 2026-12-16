import assert from "node:assert/strict";
import { it } from "node:test";
import { lookupExample, prepareLookupSheet, readLookupText, readLookupWorkbook } from "./guest-lookup-sheet";

const paste = (text: string) => prepareLookupSheet(readLookupText(text));

it("reads a pasted spreadsheet with multiline cells, leading zeros and empty rows", () => {
  const data = paste('\uFEFF姓名\t核验码\t议程\t桌号\r\n 叶青 \t0007\t"09:00 开场\r\n15:00 ""圆桌""\t三楼"\t\r\n\t\t\t\r\n罗风\t\t\t01\r\n');
  assert.deepEqual(data, {
    headers: ["姓名", "核验码", "议程", "桌号"],
    rows: [["叶青", "0007", '09:00 开场\n15:00 "圆桌"\t三楼', ""], ["罗风", "", "", "01"]]
  });
});

it("accepts comma-separated rows and treats formulas and dates as literal text", () => {
  assert.deepEqual(paste('\n姓名,日期,标签,议程\n罗风,01/07,"A,B","=SUM(1,2)"\n叶青,09/01\n').rows,
    [["罗风", "01/07", "A,B", "=SUM(1,2)"], ["叶青", "09/01", "", ""]]);
  assert.equal(prepareLookupSheet(lookupExample).rows.length, 3);
});

it("rejects malformed input without folding later guests into a cell or dropping data", () => {
  assert.throws(() => paste('姓名,议程\n叶青,"开幕式\n罗风,晚宴'), /第 2 行.*引号/);
  assert.throws(() => paste('姓名,议程\n叶青,"开幕式"尾巴'), /分隔符/);
  assert.throws(() => paste("姓名,议程\n叶青,开幕式,晚宴"), /第 2 行.*多于表头/);
  assert.throws(() => paste("姓名,,议程\n叶青,,晚宴"), /第 2 列缺少表头/);
  assert.throws(() => paste("姓名,ABC,ＡＢＣ\n叶青,01,02"), /重复/);
  assert.throws(() => paste("姓名,议程\n叶青,\0"), /无效字符/);
  assert.throws(() => paste("姓名,议程\n"), /至少一位/);
  assert.throws(() => paste("姓名\n叶青"), /列名/);
});

it("enforces the row, column, cell, header and uncompressed byte limits", () => {
  const full = "姓名\t桌号\n" + "叶青\t001\n".repeat(5000);
  assert.equal(paste(full).rows.length, 5000);
  assert.throws(() => paste(full + "罗风\t011"), /5001/);
  assert.throws(() => paste("列,".repeat(40) + "尾列"), /40 列/);
  assert.throws(() => paste("姓名," + "名".repeat(41) + "\n叶青,01"), /40 字/);
  assert.throws(() => paste("姓名,议程\n叶青," + "长".repeat(2001)), /2000 字/);
  assert.throws(() => prepareLookupSheet([["姓名", "议程"], ["叶青", "长".repeat(2001)]]), /2000 字/);
  assert.throws(() => prepareLookupSheet([["姓名", "议程"], ...Array(750).fill(["叶青", "长".repeat(2000)])]), /4 MB/);
});

it("reads multiple workbook sheets, retaining formatting and line breaks", async () => {
  const xlsx = await import("xlsx"), book = xlsx.utils.book_new();
  xlsx.utils.book_append_sheet(book, xlsx.utils.aoa_to_sheet([["填表说明"]]), "说明");
  const lookup = xlsx.utils.aoa_to_sheet([["姓名", "核验码", "议程"], ["叶青", 7, "开场\n晚宴"]]);
  lookup.B2.z = "0000";
  xlsx.utils.book_append_sheet(book, lookup, "晚宴");
  const file = new File([xlsx.write(book, { type: "array", bookType: "xlsx" })], "嘉宾.XLSX");
  const sheets = await readLookupWorkbook(file);
  assert.deepEqual(sheets.map(sheet => sheet.name), ["说明", "晚宴"]);
  assert.deepEqual(prepareLookupSheet(sheets[1].rows).rows, [["叶青", "0007", "开场\n晚宴"]]);
});

it("reads Chinese CSV and TSV files without guessing the delimiter from a field value", async () => {
  const [csv] = await readLookupWorkbook(new File(['姓名,编号\n叶青,0001\n'], "嘉宾.csv"));
  assert.equal(prepareLookupSheet(csv.rows).rows[0][1], "0001");
  const [tsv] = await readLookupWorkbook(new File(['姓名\t议程\n叶青\t"上午,下午\n晚宴"'], "嘉宾.tsv"));
  assert.equal(prepareLookupSheet(tsv.rows).rows[0][1], "上午,下午\n晚宴");
  await assert.rejects(readLookupWorkbook(new File([""], "嘉宾.txt")), /Excel/);
  await assert.rejects(readLookupWorkbook(new File([new Uint8Array(10 * 1024 * 1024 + 1)], "嘉宾.xlsx")), /10 MB/);
});
