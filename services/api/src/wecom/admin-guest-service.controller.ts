import { Body, Controller, Delete, Get, Param, Post, Query, Req, UseGuards } from "@nestjs/common";
import { AdminJwtAuthGuard } from "../admin/admin-jwt-auth.guard";
import { AdminPermissionGuard } from "../admin/admin-permission.guard";
import { RequestWithCurrentAdmin } from "../admin/current-admin";
import { RequireAdminPermissions } from "../admin/require-permissions.decorator";
import { GuestServiceCenter } from "./services/guest-service-center";

@Controller("admin/wecom/guest-service")
@UseGuards(AdminJwtAuthGuard, AdminPermissionGuard)
export class AdminGuestServiceController {
  constructor(private readonly service: GuestServiceCenter) {}

  @Get()
  @RequireAdminPermissions("conference:view", "wecom:view")
  overview(@Query("conferenceId") conferenceId: string, @Req() req: RequestWithCurrentAdmin) {
    return this.service.overview(conferenceId, req.currentAdmin!);
  }

  @Post("bindings")
  @RequireAdminPermissions("conference:view", "wecom:view", "wecom:write")
  bind(@Body() body: unknown, @Req() req: RequestWithCurrentAdmin) {
    return this.service.bind(body, req.currentAdmin!);
  }

  @Post("templates")
  @RequireAdminPermissions("conference:view", "wecom:view", "wecom:write")
  save(@Body() body: unknown, @Req() req: RequestWithCurrentAdmin) {
    return this.service.saveTemplate(body, req.currentAdmin!);
  }

  @Delete("templates/:id")
  @RequireAdminPermissions("conference:view", "wecom:view", "wecom:write")
  remove(@Param("id") id: string, @Req() req: RequestWithCurrentAdmin) {
    return this.service.removeTemplate(id, req.currentAdmin!);
  }

  @Post("preview")
  @RequireAdminPermissions("conference:view", "wecom:view", "wecom:write")
  preview(@Body() body: unknown, @Req() req: RequestWithCurrentAdmin) {
    return this.service.preview(body, req.currentAdmin!);
  }

  @Post("tasks")
  @RequireAdminPermissions("conference:view", "wecom:view", "wecom:write")
  create(@Body() body: unknown, @Req() req: RequestWithCurrentAdmin) {
    return this.service.create(body, req.currentAdmin!);
  }

  @Get("tasks/:id")
  @RequireAdminPermissions("conference:view", "wecom:view")
  detail(@Param("id") id: string) {
    return this.service.detail(id);
  }

  @Post("tasks/:id/schedule")
  @RequireAdminPermissions("conference:view", "wecom:view", "wecom:send")
  schedule(@Param("id") id: string, @Body() body: unknown, @Req() req: RequestWithCurrentAdmin) {
    return this.service.schedule(id, body, req.currentAdmin!);
  }

  @Post("tasks/:id/cancel")
  @RequireAdminPermissions("conference:view", "wecom:view", "wecom:send")
  cancel(@Param("id") id: string, @Req() req: RequestWithCurrentAdmin) {
    return this.service.cancel(id, req.currentAdmin!);
  }
}
