import { BadRequestException, Body, Controller, Get, Param, Post, Query, Req, UseGuards } from "@nestjs/common";
import { AdminJwtAuthGuard } from "../admin/admin-jwt-auth.guard";
import { AdminPermissionGuard } from "../admin/admin-permission.guard";
import { RequestWithCurrentAdmin } from "../admin/current-admin";
import { RequireAdminPermissions } from "../admin/require-permissions.decorator";
import { PrismaService } from "../prisma.service";
import { getGuestAutomationOverview } from "./services/guest-automation-overview";
import { GuestAutomationService } from "./services/guest-automation.service";
import { ok } from "./services/wecom-config.service";

@Controller("admin/wecom/guest-automation")
@UseGuards(AdminJwtAuthGuard, AdminPermissionGuard)
export class AdminGuestAutomationController {
  constructor(private readonly prisma: PrismaService, private readonly simulations: GuestAutomationService) {}

  @Get("overview")
  @RequireAdminPermissions("conference:view", "wecom:view")
  async overview(@Query("keyword") keyword = "") {
    if (typeof keyword !== "string" || keyword.length > 100) throw new BadRequestException("搜索词限 100 字");
    return ok(await getGuestAutomationOverview(this.prisma, keyword));
  }

  @Get("simulations")
  @RequireAdminPermissions("conference:view", "wecom:view")
  async list(@Req() req: RequestWithCurrentAdmin) {
    return ok(await this.simulations.list(req.currentAdmin!.id));
  }

  @Post("simulations")
  @RequireAdminPermissions("conference:view", "wecom:view", "wecom:write")
  async create(@Req() req: RequestWithCurrentAdmin, @Body() body: unknown) {
    return ok(await this.simulations.create(req.currentAdmin!.id, body));
  }

  @Post("simulations/:id/:action")
  @RequireAdminPermissions("conference:view", "wecom:view", "wecom:write")
  async control(@Req() req: RequestWithCurrentAdmin, @Param("id") id: string, @Param("action") action: string, @Body() body: unknown) {
    if (body != null && (typeof body !== "object" || Array.isArray(body) || Object.keys(body).length)) {
      throw new BadRequestException("控制模拟任务不接受额外参数");
    }
    return ok(await this.simulations.control(req.currentAdmin!.id, id, action));
  }
}
