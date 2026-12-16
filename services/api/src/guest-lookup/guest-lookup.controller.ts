import { Body, Controller, Get, Header, Ip, Param, Patch, Post, Req, ServiceUnavailableException, UseGuards } from "@nestjs/common";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { AdminJwtAuthGuard } from "../admin/admin-jwt-auth.guard";
import { AdminPermissionGuard } from "../admin/admin-permission.guard";
import { RequireAdminPermissions } from "../admin/require-permissions.decorator";
import type { RequestWithCurrentAdmin } from "../admin/current-admin";
import { GuestLookupService } from "./guest-lookup.service";

const ok = <T>(data: T) => ({ code: "OK", message: "ok", data });
const write = () => RequireAdminPermissions("guest-lookup:view", "guest-lookup:write");

@Controller("admin/guest-lookups")
@UseGuards(AdminJwtAuthGuard, AdminPermissionGuard)
@RequireAdminPermissions("guest-lookup:view")
export class AdminGuestLookupController {
  constructor(private readonly service: GuestLookupService) {}

  @Get()
  async list(@Req() request: RequestWithCurrentAdmin) {
    return ok(await this.service.list(request.currentAdmin!));
  }

  @Get(":id")
  async detail(@Req() request: RequestWithCurrentAdmin, @Param("id") id: string) {
    return ok(await this.service.detail(request.currentAdmin!, id));
  }

  @Post()
  @write()
  async create(@Req() request: RequestWithCurrentAdmin, @Body() body: unknown) {
    return ok(await this.service.save(request.currentAdmin!, body));
  }

  @Patch(":id")
  @write()
  async save(@Req() request: RequestWithCurrentAdmin, @Param("id") id: string, @Body() body: unknown) {
    return ok(await this.service.save(request.currentAdmin!, body, id));
  }

  @Post(":id/pause")
  @write()
  async pause(@Req() request: RequestWithCurrentAdmin, @Param("id") id: string, @Body() body: unknown) {
    return ok(await this.service.pause(request.currentAdmin!, id, body));
  }
}

@Controller("guest-lookups")
export class PublicGuestLookupController {
  constructor(private readonly service: GuestLookupService) {}

  @Get(":token")
  @Header("Cache-Control", "no-store")
  async meta(@Param("token") token: string) {
    return ok(await this.service.meta(token));
  }

  @Post(":token/query")
  @Header("Cache-Control", "no-store")
  async query(@Param("token") token: string, @Body() body: unknown, @Ip() ip: string) {
    return ok(await this.service.query(token, body, ip));
  }

  @Get(":token/page")
  @Header("Cache-Control", "no-store")
  @Header("Content-Type", "text/html; charset=utf-8")
  @Header("X-Robots-Tag", "noindex, nofollow")
  async page() {
    const cwd = process.cwd(), root = cwd.endsWith("/services/api") ? resolve(cwd, "../..") : cwd;
    try {
      const html = await readFile(resolve(root, "apps/admin/dist/guest-lookup.html"), "utf8");
      return html.replaceAll('"/assets/', '"/api/guest-lookup-assets/');
    } catch {
      throw new ServiceUnavailableException("查询页面暂不可用，请联系现场工作人员");
    }
  }
}
