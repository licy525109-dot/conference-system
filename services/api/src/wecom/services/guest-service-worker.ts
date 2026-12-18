import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { SUPER_ADMIN_ROLE_CODE } from "../../admin/admin-permissions";
import { PrismaService } from "../../prisma.service";
import { WecomGroupMessageService } from "./wecom-group-message.service";

@Injectable()
export class GuestServiceWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(GuestServiceWorker.name);
  private timer?: NodeJS.Timeout;
  private busy = false;
  constructor(
    private readonly prisma: PrismaService,
    private readonly messages: WecomGroupMessageService
  ) {}
  onModuleInit() {
    if (process.env.NODE_ENV === "test" || process.env.GUEST_SERVICE_WORKER_DISABLED === "true") return;
    this.timer = setInterval(
      () => void this.tick().catch(() => this.logger.error("嘉宾通知调度失败，请检查数据库和迁移状态")),
      15000
    );
    this.timer.unref();
  }
  onModuleDestroy() {
    clearInterval(this.timer);
  }

  async tick(now = new Date()) {
    if (this.busy) return;
    this.busy = true;
    try {
      const due = await this.prisma.customerGroupMessageTask.findMany({
        where: { status: "CREATED", guestPlan: { not: Prisma.DbNull }, scheduledAt: { lte: now } },
        select: { id: true, createdById: true },
        orderBy: { scheduledAt: "asc" },
        take: 20
      });
      for (const task of due) {
        try {
          // Re-check the authorizing operator's live grants, not just their original session.
          const admin = task.createdById
            ? await this.prisma.adminUser.findFirst({
                where: {
                  id: task.createdById,
                  enabled: true,
                  conferenceScopeMode: "ALL",
                  AND: ["conference:view", "wecom:view", "wecom:send"].map((code) => ({
                    roles: {
                      some: {
                        role: {
                          enabled: true,
                          OR: [{ code: SUPER_ADMIN_ROLE_CODE }, { permissions: { some: { permission: { code } } } }]
                        }
                      }
                    }
                  }))
                },
                select: { id: true, username: true, displayName: true }
              })
            : null;
          if (!admin) {
            await this.prisma.customerGroupMessageTask.updateMany({
              where: { id: task.id, status: "CREATED" },
              data: {
                status: "SKIPPED",
                errorCode: "PERMISSION_REVOKED",
                errorMessage: "创建者已失去企微发送权限",
                needConfirm: false
              }
            });
            continue;
          }
          await this.messages.createWecomTask(task.id, {
            ...admin,
            permissions: ["conference:view", "wecom:view", "wecom:send"]
          });
        } catch {
          this.logger.warn("定时任务未完成或已由其他实例领取 " + task.id);
        }
      }
      // Only poll pending groups. A missing record does not imply failure or delivery.
      const pending = await this.prisma.customerGroupMessageTask.findMany({
        where: {
          status: { in: ["WAITING_CONFIRM", "PARTIAL_FAILED"] },
          guestPlan: { not: Prisma.DbNull },
          logs: { some: { status: "WAITING_CONFIRM", providerMessageId: { not: null } } },
          updatedAt: { lt: new Date(now.getTime() - 60000) },
          createdById: { not: null },
          OR: [
            { createdAt: { gte: new Date(now.getTime() - 7 * 86400000) } },
            { scheduledAt: { gte: new Date(now.getTime() - 7 * 86400000) } }
          ]
        },
        select: { id: true, createdById: true },
        orderBy: { updatedAt: "asc" },
        take: 10
      });
      for (const task of pending) {
        try {
          await this.messages.refreshResult(task.id, null);
        } catch {
          this.logger.warn("未取得企微发送记录 " + task.id);
        }
      }
    } finally {
      this.busy = false;
    }
  }
}
