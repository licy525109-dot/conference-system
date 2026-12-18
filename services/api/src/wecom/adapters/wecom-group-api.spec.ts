import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";
import { WecomClientAdapter } from "./wecom-client.adapter";

describe("WeCom group API pagination and targeting", () => {
  const originalFetch = globalThis.fetch;
  const client = new WecomClientAdapter();
  afterEach(() => { globalThis.fetch = originalFetch; });

  it("combines list status with detail across pages and deduplicates repeated groups", async () => {
    const cursors: string[] = [];
    const details: string[] = [];
    globalThis.fetch = async (url, init) => {
      const body = JSON.parse(String(init?.body));
      if (String(url).includes("groupchat/list")) {
        cursors.push(body.cursor);
        return Response.json(body.cursor
          ? { errcode: 0, group_chat_list: [{ chat_id: "a", status: 0 }, { chat_id: "b", status: 3 }, { chat_id: "c", status: 0 }] }
          : { errcode: 0, next_cursor: "page-2", group_chat_list: [{ chat_id: "a", status: 0 }] });
      }
      details.push(body.chat_id);
      return Response.json(body.chat_id === "c" ? { errcode: 48002 } : { errcode: 0, group_chat: { name: "客户群", owner: "owner" } });
    };
    const groups = await client.listCustomerGroups("test");
    assert.deepEqual(cursors, [undefined, "page-2"]);
    assert.deepEqual(details, ["a", "b", "c"]);
    assert.deepEqual(groups.map((group) => group.status), [0, 3, "UNKNOWN"]);
  });

  it("requests every send-result page with the same message and owner", async () => {
    const calls: any[] = [];
    globalThis.fetch = async (url, init) => {
      assert.match(String(url), /externalcontact\/get_groupmsg_send_result/);
      const body = JSON.parse(String(init?.body));
      calls.push(body);
      return Response.json({ errcode: 0, next_cursor: body.cursor ? "" : "next", send_list: [{ chat_id: body.cursor ? "b" : "a", status: 1 }] });
    };
    const records = await client.getGroupMessageSendResult("test", "m", "u");
    assert.deepEqual(records.map((row) => row.chat_id), ["a", "b"]);
    assert.deepEqual(calls.map(({ msgid, userid, cursor }) => [msgid, userid, cursor]), [["m", "u", undefined], ["m", "u", "next"]]);
  });

  it("fails closed on repeated cursors and invalid batch scopes", async () => {
    globalThis.fetch = async () => Response.json({ errcode: 0, next_cursor: "duplicate" });
    await assert.rejects(client.getGroupMessageSendResult("test", "m", "u"), /重复分页游标/);
    for (const groups of [[], [{ chatId: "a", ownerUserId: "u" }, { chatId: "b", ownerUserId: "v" }]]) {
      await assert.rejects(client.createCustomerGroupMessageTask("test", { groups, contentJson: { content: "会务" } }), /同一群主/);
    }
  });

  it("posts only explicit IDs with a single sender", async () => {
    let payload;
    globalThis.fetch = async (_url, init) => {
      payload = JSON.parse(String(init?.body));
      return Response.json({ errcode: 0, msgid: "m" });
    };
    await client.createCustomerGroupMessageTask("test", {
      groups: [{ chatId: "a", ownerUserId: "u" }, { chatId: "b", ownerUserId: "u" }],
      contentJson: { content: "请核实" }
    });
    assert.deepEqual(payload, { chat_type: "group", chat_id_list: ["a", "b"], sender: "u", allow_select: false, text: { content: "请核实" } });
  });
});
