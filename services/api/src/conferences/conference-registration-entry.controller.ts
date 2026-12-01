import { Body, Controller, Get, Header, Param, Post, Query, StreamableFile } from "@nestjs/common";
import { InvitationWechatService } from "../invitations/invitation-wechat.service";
import { ConferenceRegistrationEntryService } from "./conference-registration-entry.service";

@Controller("conferences/:id")
export class ConferenceRegistrationEntryController {
  constructor(private readonly entry: ConferenceRegistrationEntryService, private readonly wechat: InvitationWechatService) {}

  @Post("registration-link")
  async link(@Param("id") id: string, @Body() body: { skuId?: unknown; couponCode?: unknown } | undefined) {
    return { code: "OK", message: "ok", data: { url: await this.entry.link(id, body ?? {}) } };
  }

  @Get("registration-code")
  @Header("Cache-Control", "private, no-store")
  async code(@Param("id") id: string, @Query() query: Record<string, string>) {
    const target = await this.entry.destination(id, query);
    const bytes = await this.wechat.registrationCode(`${target.path}?${target.query}`);
    return new StreamableFile(bytes, { type: bytes[0] === 137 ? "image/png" : "image/jpeg" });
  }
}
