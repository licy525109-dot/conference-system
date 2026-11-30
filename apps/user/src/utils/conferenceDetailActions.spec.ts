import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ConferenceDetailRichTextElementNode, ConferenceDetailRichTextNode } from "@conference/shared";
import { additionalDetailContactActions, buildDetailRichParts, findDetailContactActions } from "./conferenceDetailActions";

const phone = "13800001234";
const dial = { kind: "phone", value: phone };
const copy = { kind: "wechat", value: phone };
const text = (value: string): ConferenceDetailRichTextNode => ({ type: "text", text: value });
const element = (
  name: ConferenceDetailRichTextElementNode["name"],
  children: ConferenceDetailRichTextNode[],
  attrs: Record<string, string> = {}
): ConferenceDetailRichTextElementNode => ({ name, attrs, children });

describe("existing conference detail contacts", () => {
  it("supports the published phone and same-WeChat wording even across inline formatting", () => {
    const paragraph = element("p", [text("报名咨询：王老师 "), element("strong", [text(phone)]), text("（同微信号）")]);
    assert.deepEqual(buildDetailRichParts([paragraph]), [
      { type: "rich", nodes: [paragraph] },
      { type: "actions", actions: [dial, copy] }
    ]);
  });

  it("distinguishes phone-only, WeChat-only and multiple contacts", () => {
    assert.deepEqual(findDetailContactActions(phone), [dial]);
    assert.deepEqual(findDetailContactActions("咨询电话 +86 138 0000 1234"), [{ kind: "phone", value: "+86" + phone }]);
    assert.deepEqual(findDetailContactActions("咨询微信号：" + phone), [copy]);
    assert.deepEqual(findDetailContactActions("微信号：teacher_01"), [{ kind: "wechat", value: "teacher_01" }]);
    assert.deepEqual(findDetailContactActions("咨询：王老师 " + phone + "（微信同号），陈老师 13900005678"), [
      dial, copy, { kind: "phone", value: "13900005678" }
    ]);
  });

  it("leaves unrelated order numbers, numeric substrings, links and separate paragraphs alone", () => {
    assert.deepEqual(findDetailContactActions("订单号 " + phone), []);
    assert.deepEqual(findDetailContactActions("咨询电话 " + phone + "000"), []);
    assert.deepEqual(findDetailContactActions("联系 https://example.test/" + phone), []);
    const parts = buildDetailRichParts([
      element("p", [text("联系电话")]), element("p", [text("订单编号：" + phone)]),
      element("p", [element("a", [text("咨询电话 " + phone)], { href: "https://example.test" })])
    ]);
    assert.equal(parts.length, 1);
    assert.equal(parts[0].type, "rich");
  });

  it("omits only actions already available on the configured card", () => {
    const actions = findDetailContactActions("咨询电话 " + phone + "（同微信号）");
    const contact = { name: "", phone: "+86 138-0000-1234", wechatId: "", qrImageUrl: "" };
    assert.deepEqual(additionalDetailContactActions(actions, contact), [copy]);
    assert.deepEqual(additionalDetailContactActions(actions, { ...contact, wechatId: phone }), []);
    assert.deepEqual(additionalDetailContactActions(actions, { ...contact, phone: "", qrImageUrl: "/uploads/code.png" }), [dial, copy]);
  });

  it("renders editor images in document order and preserves nested list and link markup", () => {
    const src = "/uploads/conferences/example.png";
    const img = element("img", [], { src, alt: "微信二维码", style: "width:80%" });
    const p = element("p", [text("之前"), img, text("之后")]);
    const linked = element("ol", [element("li", [element("a", [img], { href: "https://example.test" })])]);
    assert.deepEqual(buildDetailRichParts([p, linked]), [
      { type: "rich", nodes: [{ ...p, children: [text("之前")] }] },
      { type: "image", src, alt: "微信二维码", style: "width:80%" },
      { type: "rich", nodes: [{ ...p, children: [text("之后")] }, linked] },
      { type: "preview", src }
    ]);
  });
});
