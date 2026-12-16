import { guestLookupKey, type GuestLookupDraft, type GuestLookupField } from "@conference/shared";
import type { LookupImportData } from "./guest-lookup-sheet";

export function blankLookup(): GuestLookupDraft {
  return {
    title: "", description: "请输入参会时登记的姓名，查看您的个人安排。",
    nameColumn: -1, codeColumn: -1, codeLabel: "核验码", requireCode: false, theme: "jade",
    headers: [], fields: [], rows: []
  };
}

const namePattern = /^(?:姓名|嘉宾姓名|嘉宾名字|嘉宾|参会人姓名|参会姓名|名字|name|fullname)$/i;
const codePattern = /^(?:核验码|查询码|嘉宾编号|参会编号|报名编号|手机尾号|手机号?后四位|手机尾号后四位|工号|code)$/i;
const seat = /^(?:(?:所在|晚宴|晚餐|用餐|宴会|餐桌|餐|席位|就餐|主会场)\s*)?(?:桌号|桌次|桌位|桌名|席位|座位号?|座席号?|座号|桌|桌数|桌台号)$/;
const agenda = /^(?:个人|参与|参会|我的|所参与的|活动|演讲|会议|出席|嘉宾)?(?:议程|日程|行程|环节|流程)(?:安排|时间|内容|名称|信息)?[一二三四五六七八九十\d]*$/;
const common = /^(?:(?:晚宴|晚餐|用餐|就餐|宴会|午餐|午宴|晚会|餐饮|活动|演讲|会议|会场|签到|入场|集合|报到|彩排|分享|接驳|候场|出场)?(?:地点|地址|时间|场地|安排|位置|主题)|晚宴|晚宴厅|宴会厅|分会场|会场|参会角色|角色|身份|嘉宾身份|嘉宾角色|会议角色|参会身份|温馨提示|注意事项|参会须知|会务提示|交通指引)$/;

function key(header: string) {
  return guestLookupKey(header).replace(/\s/g, "").toLowerCase();
}
export function suggestField(label: string, column: number): GuestLookupField {
  const name = key(label);
  return { column, label, kind: seat.test(name) ? "highlight" : agenda.test(name) ? "agenda" : "normal" };
}

// On replacement, retain only explicitly matched headers. Never disclose an unfamiliar new column by default.
export function applyLookupSheet(draft: GuestLookupDraft, sheet: LookupImportData): GuestLookupDraft {
  const { headers, rows } = sheet;
  const names = headers.map(key);
  const oldIndex = (column: number) => {
    const previous = draft.headers[column];
    return previous ? headers.indexOf(previous) : -1;
  };
  const replacing = draft.headers.length > 0;
  const nameColumn = replacing ? oldIndex(draft.nameColumn) : names.findIndex(name => namePattern.test(name));
  const codeColumn = replacing ? oldIndex(draft.codeColumn) : names.findIndex(name => codePattern.test(name));
  const fields = replacing
    ? draft.fields.map(field => ({ ...field, column: oldIndex(field.column) })).filter(field => field.column >= 0)
    : headers.map(suggestField).filter(({ column, kind }) => kind !== "normal" || common.test(names[column]));
  const codeLabel = !replacing && codeColumn >= 0 ? headers[codeColumn] : draft.codeLabel;
  return { ...draft, headers, rows, fields, nameColumn, codeColumn, codeLabel };
}
