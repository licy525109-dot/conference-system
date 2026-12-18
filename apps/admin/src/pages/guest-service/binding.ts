import type { Attendee, ServiceGroup } from "./model";

export const columns = ["客户群ID", "群名称", "嘉宾姓名", "报名编号", "角色", "分论坛"];

export function draftFor(group: ServiceGroup) {
  return {
    groupId: group.id, groupName: group.name, updatedAt: group.updatedAt,
    attendeeId: group.guestAttendeeId ?? null, guestName: group.guestName || "",
    roles: [...group.guestRoles], forum: group.guestForum || "", suggested: false
  };
}
export type Binding = ReturnType<typeof draftFor>;

export function assign(row: Binding, attendee?: Attendee) {
  row.suggested = false;
  row.attendeeId = attendee?.id || null;
  row.guestName = attendee?.name || "";
  if (attendee && !row.roles.length) row.roles = [...attendee.roles];
}

// Suggest only a unique complete name. Never break ties by sheet or roster order.
export function suggest(row: Binding, attendees: Attendee[]) {
  if (row.attendeeId) return;
  const tokens = row.groupName.split(/[\s,，、|｜:：\-—_()（）【】\[\]·/]+/);
  const matches = attendees.filter(a => a.name && (row.guestName ? a.name === row.guestName : tokens.includes(a.name)));
  if (matches.length === 1) {
    assign(row, matches[0]);
    row.suggested = true;
  }
}

export function parseBindings(sheet: string[][], groups: ServiceGroup[], attendees: Attendee[]) {
  const header = sheet[0]?.map(cell => cell.trim()) || [];
  if (!header.includes("客户群ID") && !header.includes("群名称")) throw new Error("首行缺少客户群ID或群名称，请下载模板填写");
  if (new Set(header.filter(Boolean)).size !== header.filter(Boolean).length) throw new Error("表头有重名列，请核对");
  const used = new Set<string>();
  const rows: Binding[] = [];
  sheet.slice(1).forEach((cells, index) => {
    if (!cells.some(cell => cell.trim())) return;
    if (rows.length >= 1000) throw new Error("每批最多关联 1000 个群，请分批导入");
    const get = (key: string) => cells[header.indexOf(key)]?.trim() || "";
    const line = "第 " + (index + 2) + " 行";
    const chat = get("客户群ID"), name = get("群名称"), guest = get("嘉宾姓名"), number = get("报名编号");
    const candidates = groups.filter(g => chat ? g.chatId === chat : name && g.name === name);
    if (candidates.length !== 1) throw new Error(line + "无法唯一匹配客户群，请核对群所属会议或填写客户群ID");
    const group = candidates[0];
    if (name && group.name !== name) throw new Error(line + "群名称与客户群ID不一致");
    if (used.has(group.id)) throw new Error(line + "重复填写同一客户群，请将多个角色写入一格");
    used.add(group.id);
    const row = draftFor(group);
    if (number) {
      const people = attendees.filter(a => a.registrationNo === number && (!guest || a.name === guest));
      if (people.length !== 1) throw new Error(line + "报名编号与嘉宾无法唯一匹配，请核对姓名、编号和报名权限");
      assign(row, people[0]);
    } else if (guest && guest !== row.guestName) {
      if (row.attendeeId) throw new Error(line + "已有报名关联，更换嘉宾请填写对应报名编号");
      row.guestName = guest;
    }
    if (get("角色")) row.roles = [...new Set(get("角色").split(/[,，、;；|｜\n]+/).map(v => v.trim()).filter(Boolean))];
    if (get("分论坛")) row.forum = get("分论坛");
    if (!number && guest) suggest(row, attendees);
    rows.push(row);
  });
  if (!rows.length) throw new Error("请在表头下填写要绑定的服务群");
  return rows;
}
