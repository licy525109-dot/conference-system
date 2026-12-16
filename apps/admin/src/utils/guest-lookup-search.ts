import { guestLookupKey, type GuestLookupDraft } from "@conference/shared";

const tableHeader = /(?:桌号|桌台号|桌次|桌位|桌名|桌编号|餐桌)$|^(?:桌|所在桌|晚宴桌|table(?:no\.?|number)?)$/i;

function tableKey(value: string) {
  return guestLookupKey(value).replace(/\s/g, "").toLowerCase()
    .replace(/(?:号桌|桌)$/, "").replace(/^第?(\d+)号?$/, "$1").replace(/^0+(?=\d+$)/, "");
}

type Table = { key: string; label: string; indices: Set<number> };

export function rosterTables(draft: GuestLookupDraft) {
  const columns = draft.headers.flatMap((header, column) => {
    if (column === draft.nameColumn || column === draft.codeColumn) return [];
    const label = draft.fields.find(field => field.column === column)?.label;
    return [header, label].some(text => text && tableHeader.test(guestLookupKey(text).replace(/\s/g, ""))) ? [column] : [];
  });
  const tables = new Map<string, Table>();
  if (!columns.length) return tables;
  draft.rows.forEach((row, index) => {
    for (const column of columns) {
      const label = row[column]?.trim();
      if (!label) continue;
      const key = tableKey(label);
      if (!key) continue;
      if (!tables.has(key)) tables.set(key, { key, label, indices: new Set() });
      tables.get(key)!.indices.add(index);
    }
  });
  return tables;
}

// An exact table query takes priority over partial names such as "Alex" when looking up A.
// With an explicit table filter, the text box searches names within that table.
export function rosterSearch(tables: Map<string, Table>, selection: string, search: string) {
  const table = tables.get(selection || tableKey(search));
  const namePart = !selection && table ? "" : guestLookupKey(search).toLowerCase();
  return {
    table,
    matches: (name: string, index: number) =>
      (!table || table.indices.has(index)) && (!namePart || name.toLowerCase().includes(namePart))
  };
}
