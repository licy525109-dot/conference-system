import { Body, Controller, Header, Headers, HttpCode, Param, Post, Req, UseGuards } from "@nestjs/common";
import { AdminJwtAuthGuard } from "../admin/admin-jwt-auth.guard";
import { AdminPermissionGuard } from "../admin/admin-permission.guard";
import { AllowConferenceScopedAdmin } from "../admin/conference-scope";
import type { RequestWithCurrentAdmin } from "../admin/current-admin";
import { RequireAdminPermissions } from "../admin/require-permissions.decorator";
import { WpsRelayService } from "./wps-relay.service";

const ok = <T>(data: T) => ({ code: "OK", data });

@Controller("admin/live-board/:conferenceId/wps")
@UseGuards(AdminJwtAuthGuard, AdminPermissionGuard)
@AllowConferenceScopedAdmin()
@RequireAdminPermissions("live-board:view")
export class WpsAdminController {
  constructor(private readonly service: WpsRelayService) {}

  @Post("create")
  @HttpCode(200)
  async create(@Param("conferenceId") id: string, @Body() body: unknown, @Req() request: RequestWithCurrentAdmin) {
    return ok(await this.service.create(id, body, request.currentAdmin!));
  }

  @Post("read")
  @HttpCode(200)
  async read(@Param("conferenceId") id: string, @Body() body: unknown, @Req() request: RequestWithCurrentAdmin) {
    return ok(await this.service.read(id, body, request.currentAdmin!));
  }

  @Post("share")
  @HttpCode(200)
  async share(@Param("conferenceId") id: string, @Body() body: unknown, @Req() request: RequestWithCurrentAdmin) {
    return ok(await this.service.share(id, body, request.currentAdmin!));
  }

  @Post("view")
  @HttpCode(200)
  async view(@Param("conferenceId") id: string, @Body() body: unknown, @Req() request: RequestWithCurrentAdmin) {
    return ok(await this.service.view(id, body, request.currentAdmin!));
  }

  @Post("close")
  @HttpCode(200)
  async close(@Param("conferenceId") id: string, @Body() body: unknown, @Req() request: RequestWithCurrentAdmin) {
    return ok(await this.service.close(id, body, request.currentAdmin!));
  }
}

// The add-in has only a write-only, short-lived channel. It never receives an admin identity.
@Controller("live-board-wps")
export class WpsSenderController {
  constructor(private readonly service: WpsRelayService) {}

  @Post("pair")
  @HttpCode(200)
  @Header("Cache-Control", "private, no-store")
  async pair(@Body() body: unknown) {
    return ok(await this.service.pair(body));
  }

  @Post("frame")
  @HttpCode(200)
  @Header("Cache-Control", "private, no-store")
  async frame(@Headers("authorization") authorization: string | undefined, @Body() body: unknown) {
    return ok(await this.service.frame(authorization, body));
  }

  @Post("page")
  @HttpCode(200)
  @Header("Cache-Control", "private, no-store")
  async page(@Headers("authorization") authorization: string | undefined, @Body() body: unknown) {
    return ok(await this.service.page(authorization, body));
  }
}
