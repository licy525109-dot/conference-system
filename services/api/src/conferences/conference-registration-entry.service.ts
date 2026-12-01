import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import { ConferenceStatus, RegistrationSkuStatus } from "@prisma/client";
import { WechatAuthService } from "../auth/wechat-auth.service";
import { PrismaService } from "../prisma.service";

type Destination = { path: "pages/registration/form" | "pages/conference/detail"; query: string };
type LinkOptions = { skuId?: unknown; couponCode?: unknown };

@Injectable()
export class ConferenceRegistrationEntryService {
  // Reuse the same WeChat link for repeated visits and concurrent clicks.
  private readonly links = new Map<string, { expiresAt: number; result: Promise<string> }>();

  constructor(private readonly prisma: PrismaService, private readonly wechat: WechatAuthService) {}

  async destination(id: string, options: LinkOptions = {}): Promise<Destination> {
    const skuId = options.skuId ?? "";
    const coupon = options.couponCode ?? "";
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(id) || typeof skuId !== "string" || !/^[a-zA-Z0-9_-]{0,64}$/.test(skuId)
      || typeof coupon !== "string" || coupon.length > 128) throw new BadRequestException("报名入口参数无效");
    const meeting = await this.prisma.conference.findFirst({
      where: { id, status: ConferenceStatus.PUBLISHED },
      select: { id: true, skus: { where: { id: skuId, status: RegistrationSkuStatus.ACTIVE }, select: { id: true } } }
    });
    if (!meeting) throw new NotFoundException("活动未发布或不存在");
    if (skuId && !meeting.skus.length) throw new NotFoundException("该活动的票种已下架或不存在");
    const query = skuId ? new URLSearchParams({ conferenceId: meeting.id, skuId }) : new URLSearchParams({ id: meeting.id });
    // Only issued codes produce distinct links. The registration flow checks coupon eligibility.
    if (coupon.trim()) {
      const record = await this.prisma.coupon.findUnique({ where: { code: coupon.trim() }, select: { code: true } });
      if (!record) throw new BadRequestException("优惠码不存在，请核对后重试");
      query.set("couponCode", record.code);
    }
    return { path: skuId ? "pages/registration/form" : "pages/conference/detail", query: query.toString() };
  }

  async link(id: string, options: LinkOptions) {
    const target = await this.destination(id, options);
    const key = `${target.path}?${target.query}`;
    const previous = this.links.get(key);
    if (previous && previous.expiresAt > Date.now()) return previous.result;
    if (this.links.size >= 512) this.links.delete(this.links.keys().next().value!);
    const result = this.wechat.generateConferenceRegistrationLink(target.path, target.query);
    this.links.set(key, { expiresAt: Date.now() + 27 * 86400000, result });
    try {
      return await result;
    } catch (error) {
      if (this.links.get(key)?.result === result) this.links.delete(key);
      throw error;
    }
  }
}
