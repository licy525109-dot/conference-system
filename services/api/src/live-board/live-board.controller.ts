import { Body, Controller, Get, Param, Patch, Post, Query, Req, UseGuards } from "@nestjs/common";
import { AdminJwtAuthGuard } from "../admin/admin-jwt-auth.guard";
import { AdminPermissionGuard } from "../admin/admin-permission.guard";
import { AllowConferenceScopedAdmin } from "../admin/conference-scope";
import type { RequestWithCurrentAdmin } from "../admin/current-admin";
import { RequireAdminPermissions } from "../admin/require-permissions.decorator";
import { LiveBoardService } from "./live-board.service";

const ok = <T>(data: T) => ({ code: "OK", message: "ok", data });

@Controller("admin/live-board")
@UseGuards(AdminJwtAuthGuard, AdminPermissionGuard)
@AllowConferenceScopedAdmin()
@RequireAdminPermissions("live-board:view")
export class LiveBoardController {
  constructor(private readonly service: LiveBoardService) {}

  @Get()
  async list(@Req() request: RequestWithCurrentAdmin) {
    return ok(await this.service.list(request.currentAdmin!));
  }

  @Post("external")
  @RequireAdminPermissions("live-board:view", "live-board:direct")
  async createExternal(@Body() body: unknown, @Req() request: RequestWithCurrentAdmin) {
    return ok(await this.service.createExternal(body, request.currentAdmin!));
  }

  @Get(":conferenceId")
  async read(@Param("conferenceId") id: string, @Query() versions: Record<string, unknown>,
    @Req() request: RequestWithCurrentAdmin) {
    return ok(await this.service.read(id, versions, request.currentAdmin!));
  }

  @Patch(":conferenceId")
  async patch(@Param("conferenceId") id: string, @Body() body: unknown, @Req() request: RequestWithCurrentAdmin) {
    return ok(await this.service.patch(id, body, request.currentAdmin!));
  }
}
