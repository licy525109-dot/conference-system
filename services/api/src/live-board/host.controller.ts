import { Body, Controller, HttpCode, Param, Post, Req, UseGuards } from "@nestjs/common";
import { AdminJwtAuthGuard } from "../admin/admin-jwt-auth.guard";
import { AdminPermissionGuard } from "../admin/admin-permission.guard";
import { AllowConferenceScopedAdmin } from "../admin/conference-scope";
import type { RequestWithCurrentAdmin } from "../admin/current-admin";
import { RequireAdminPermissions } from "../admin/require-permissions.decorator";
import { HostService } from "./host.service";

@Controller("admin/live-board/:conferenceId/host")
@UseGuards(AdminJwtAuthGuard, AdminPermissionGuard)
@AllowConferenceScopedAdmin()
@RequireAdminPermissions("live-board:view")
export class HostController {
  constructor(private readonly service: HostService) {}

  @Post(":action")
  @HttpCode(200)
  async handle(@Param("conferenceId") id: string, @Param("action") action: string,
    @Body() body: unknown, @Req() request: RequestWithCurrentAdmin) {
    return { code: "OK", data: await this.service.handle(id, action, body, request.currentAdmin!) };
  }
}
