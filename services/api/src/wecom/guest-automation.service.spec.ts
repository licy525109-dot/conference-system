import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BadRequestException, ConflictException, NotFoundException } from "@nestjs/common";
import { GUARDS_METADATA } from "@nestjs/common/constants";
import { AdminJwtAuthGuard } from "../admin/admin-jwt-auth.guard";
import { AdminPermissionGuard } from "../admin/admin-permission.guard";
import { REQUIRED_ADMIN_PERMISSIONS } from "../admin/require-permissions.decorator";
import { PrismaService } from "../prisma.service";
import { AdminGuestAutomationController } from "./admin-guest-automation.controller";
import { GuestAutomationService } from "./services/guest-automation.service";

const start = new Date("2026-12-01T00:00:00.000Z");
const config = { scope: "AB", intervalMs: 5000, mode: "ok" };
const fixture = {
  id: "fixture", createdById: "operator", activeKey: "operator", createdAt: start, updatedAt: start,
  version: 2, status: "RUNNING", note: "", round: 0, entries: [], nextAt: start, scheduledAt: start, ...config
};

describe("guest automation simulation service", () => {
  it("requires all-conference and WeCom permissions, with separate write access", () => {
    const c = AdminGuestAutomationController;
    assert.deepEqual(Reflect.getMetadata(GUARDS_METADATA, c), [AdminJwtAuthGuard, AdminPermissionGuard]);
    for (const action of ["overview", "list", "create", "control"] as const) {
      const required = ["conference:view", "wecom:view"];
      if (action === "create" || action === "control") required.push("wecom:write");
      assert.deepEqual(Reflect.getMetadata(REQUIRED_ADMIN_PERMISSIONS, c.prototype[action]), required);
    }
  });

  it("rejects live fields, implicit recipients, invalid times, cross-month estimates and unsupported controls", async () => {
    const service = new GuestAutomationService({} as PrismaService);
    for (const patch of [
      { chatId: "example" }, { text: "example" }, { createdById: "other" }, { scope: "C" },
      { intervalMs: 1 }, { mode: "send" }, { scheduledAt: "2026-12-02T00:00:00" },
      { scheduledAt: start.toISOString() }, { scheduledAt: "2027-01-20T00:00:00Z" }
    ]) {
      await assert.rejects(service.create("a", { ...config, ...patch }, start), BadRequestException);
    }
    await assert.rejects(service.create("a", config, new Date("2026-12-31T15:59:59Z")), BadRequestException);
    await assert.rejects(service.control("a", "wrong", "send"), BadRequestException);
  });

  it("scopes data to the operator and never exposes internal locks", async () => {
    const prisma = { guestAutomationSimulation: {
      findMany: async ({ where, take }: { where: unknown; take: number }) => {
        assert.deepEqual(where, { createdById: "operator" });
        assert.equal(take, 10);
        return [fixture];
      },
      findFirst: async ({ where }: { where: unknown }) => {
        assert.deepEqual(where, { id: "fixture", createdById: "other" });
        return null;
      }
    } } as unknown as PrismaService;
    const service = new GuestAutomationService(prisma);
    const job = (await service.list("operator")).items[0];
    assert.equal(job.id, "fixture");
    for (const key of ["activeKey", "version", "createdById"]) assert.equal(key in job, false);
    await assert.rejects(service.control("other", "fixture", "stop"), NotFoundException);
  });

  it("does not overwrite a concurrent pause, tick, or stop", async () => {
    const prisma = { guestAutomationSimulation: {
      findFirst: async () => fixture,
      updateManyAndReturn: async ({ where }: { where: unknown }) => {
        assert.deepEqual(where, { id: "fixture", createdById: "operator", version: 2, status: "RUNNING" });
        return [];
      }
    } } as unknown as PrismaService;
    const service = new GuestAutomationService(prisma);
    await assert.rejects(service.control("operator", "fixture", "pause"), ConflictException);
    await assert.rejects(service.control("operator", "fixture", "resume"), ConflictException);
  });

  it("releases the lock without sending again when the server comes back in a new month", async () => {
    let result: Record<string, unknown> | undefined;
    const prisma = { guestAutomationSimulation: {
      findMany: async () => [fixture],
      updateMany: async ({ where, data }: { where: unknown; data: Record<string, unknown> }) => {
        assert.deepEqual(where, { id: "fixture", version: 2, status: "RUNNING" });
        result = data;
        return { count: 1 };
      }
    } };
    await new GuestAutomationService(prisma as unknown as PrismaService).tick(new Date("2026-12-31T16:00:00Z"));
    assert.equal(result?.status, "BLOCKED");
    assert.equal(result?.activeKey, null);
    assert.equal(result?.entries, undefined);
    assert.deepEqual(result?.version, { increment: 1 });
  });
});
