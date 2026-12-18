import { Body, Controller, Get, Param, Post, Query, Req, UseGuards } from "@nestjs/common";
import { RequestWithCurrentUser } from "../auth/current-user";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import { GuestReceiptService } from "./guest-receipt.service";
import { GuestScheduleService } from "./guest-schedule.service";

@Controller("guest-schedules")
@UseGuards(JwtAuthGuard)
export class GuestScheduleController {
  constructor(
    private readonly schedules: GuestScheduleService,
    private readonly receipts: GuestReceiptService
  ) {}

  @Get("my")
  my(@Req() request: RequestWithCurrentUser, @Query() query: Record<string, unknown>) {
    return this.schedules.listMine(request.currentUser!, query);
  }

  @Get("my/notices")
  notices(@Req() request: RequestWithCurrentUser) {
    return this.receipts.listMine(request.currentUser!.id);
  }

  @Post("my/notices/:taskId/receipt")
  receipt(@Req() request: RequestWithCurrentUser, @Param("taskId") taskId: string, @Body() body: Record<string, unknown>) {
    return this.receipts.respond(request.currentUser!.id, taskId, body);
  }

  @Get("subscription-config")
  subscriptionConfig() {
    return this.schedules.getSubscriptionConfig();
  }
}
