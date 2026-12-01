import assert from "node:assert/strict";
import { it } from "node:test";
import type { WechatAuthService } from "../auth/wechat-auth.service";
import type { PrismaService } from "../prisma.service";
import { ConferenceRegistrationEntryService } from "./conference-registration-entry.service";

function setup(failOnce = false) {
  const calls: string[] = [];
  const prisma = {
    conference: { async findFirst({ where, select }: { where: { id: string; status: string }; select: { skus: { where: { id: string; status: string } } } }) {
      assert.equal(where.status, "PUBLISHED");
      assert.equal(select.skus.where.status, "ACTIVE");
      return where.id === "event-a" ? { id: where.id, skus: select.skus.where.id === "seat" ? [{ id: "seat" }] : [] } : null;
    } },
    coupon: { async findUnique({ where }: { where: { code: string } }) { return where.code === "优惠 A" ? { code: where.code } : null; } }
  };
  const wechat = { async generateConferenceRegistrationLink(path: string, query: string) {
    calls.push(path + "?" + query);
    if (failOnce) { failOnce = false; throw Error("upstream unavailable"); }
    return "https://wxaurl.cn/test-link";
  } };
  return { service: new ConferenceRegistrationEntryService(prisma as unknown as PrismaService, wechat as unknown as WechatAuthService), calls };
}

it("hands off the selected published meeting and active ticket to the registration form, reusing simultaneous links", async () => {
  const { service, calls } = setup();
  const options = { skuId: "seat", couponCode: "优惠 A" };
  assert.deepEqual(await Promise.all([service.link("event-a", options), service.link("event-a", options)]), ["https://wxaurl.cn/test-link", "https://wxaurl.cn/test-link"]);
  assert.deepEqual(calls, ["pages/registration/form?conferenceId=event-a&skuId=seat&couponCode=%E4%BC%98%E6%83%A0+A"]);
  assert.deepEqual(await service.destination("event-a"), { path: "pages/conference/detail", query: "id=event-a" });
});

it("protects unpublished meetings and foreign tickets and reports an unissued coupon before handoff", async () => {
  const { service, calls } = setup();
  await assert.rejects(service.link("draft", { skuId: "seat" }), /未发布/);
  await assert.rejects(service.link("event-a", { skuId: "other-event-ticket" }), /票种/);
  await assert.rejects(service.link("event-a", { skuId: "seat&path=other" }), /无效/);
  assert.equal(calls.length, 0);
  await assert.rejects(service.link("event-a", { skuId: "seat", couponCode: "not-issued" }), /优惠码不存在/);
  await service.link("event-a", { skuId: "seat" });
  assert.deepEqual(calls, ["pages/registration/form?conferenceId=event-a&skuId=seat"]);
});

it("allows a retry after a transient WeChat failure", async () => {
  const { service, calls } = setup(true);
  await assert.rejects(service.link("event-a", { skuId: "seat" }), /unavailable/);
  assert.equal(await service.link("event-a", { skuId: "seat" }), "https://wxaurl.cn/test-link");
  assert.equal(calls.length, 2);
});
