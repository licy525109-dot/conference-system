import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { columns, draftFor, parseBindings, suggest } from "./binding";
import type { ServiceGroup } from "./model";

const group: ServiceGroup = {
  id: "g1", chatId: "chat1", name: "春季会·林一·服务群", ownerUserId:"owner", ownerName:null,
  conferenceId:null, status:"ACTIVE", enabled:true, guestRoles:[], guestName:null, guestAttendeeId:null,
  guestForum:null, updatedAt:"2026-12-18T01:00:00.000Z"
};
const guest = { id: "a", name:"林一", registrationNo:"0010", canReceive:true, roles:["分享嘉宾"] };
const duplicate = { ...guest, id:"b", registrationNo:"0020" };

describe("嘉宾服务群匹配", () => {
  it("只建议唯一全名，拒绝重名和部分匹配", () => {
    const draft = draftFor(group);
    suggest(draft, [guest, duplicate]);
    assert.equal(draft.attendeeId, null);
    suggest(draft, [{ ...guest, name: "林" }]);
    assert.equal(draft.attendeeId, null);
    suggest(draft, [guest]);
    assert.equal(draft.attendeeId, guest.id);
    assert.equal(draft.suggested, true);
    assert.deepEqual(draft.roles, ["分享嘉宾"]);
  });
  it("按群和报名编号消歧，保留多角色和分论坛", () => {
    const [row] = parseBindings([columns, ["chat1", group.name, "林一", "0020", "主理人，分享嘉宾、主理人", "A厅"]],
      [group, {...group,id:"g2",chatId:"chat2"}], [guest, duplicate]);
    assert.equal(row.groupId,group.id);
    assert.equal(row.attendeeId,duplicate.id);
    assert.deepEqual(row.roles,["主理人","分享嘉宾"]);
    assert.equal(row.forum,"A厅");
    assert.equal(row.updatedAt,group.updatedAt);
    assert.deepEqual(group.guestRoles,[]);
  });
  it("拒绝错群、错人、跨会及重复行", () => {
    const load = (...rows: string[][]) => parseBindings([columns, ...rows], [group], [guest]);
    assert.throws(() => load(["chat1","另一群"]), /不一致/);
    assert.throws(() => load(["其他会议群ID",group.name]), /无法唯一匹配/);
    assert.throws(() => load(["chat1","","张二","0010"]), /报名编号/);
    assert.throws(() => load(["chat1"], ["",group.name]), /重复/);
    assert.throws(() => parseBindings([columns,["",group.name]], [group, {...group, id:"g2", chatId:"chat2"}],[]), /无法唯一/);
  });
  it("未报名嘉宾可手填，已绑定报名不可静默更名", () => {
    const [manual] = parseBindings([columns, ["chat1","","新嘉宾","","参会嘉宾"]],[group],[guest]);
    assert.equal(manual.guestName,"新嘉宾");
    assert.equal(manual.attendeeId,null);
    assert.throws(() => parseBindings([columns,["chat1","","张二"]],[{...group,guestAttendeeId:guest.id,guestName:guest.name}],[guest]), /已有报名关联/);
  });
  it("不按表格前100行截断", () => {
    const groups = Array.from({length:145}, (_, i) => ({...group,id:"g"+i,chatId:"c"+i}));
    const rows = parseBindings([columns,...groups.map(g => [g.chatId,"","嘉宾 " + g.id,"","主理人"])],groups,[]);
    assert.equal(rows.length,145);
    assert.equal(rows.at(-1)?.groupId,"g144");
  });
});
