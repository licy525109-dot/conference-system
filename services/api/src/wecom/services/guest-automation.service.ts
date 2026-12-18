import {
  BadRequestException, ConflictException, Injectable, Logger, NotFoundException,
  OnModuleDestroy, OnModuleInit, ServiceUnavailableException
} from "@nestjs/common";
import { GuestAutomationSimulation, Prisma } from "@prisma/client";
import { PrismaService } from "../../prisma.service";
import { SimConfig, SimEntry, stepSimulation } from "./guest-simulation";

const active = ["SCHEDULED", "RUNNING"];
const intervals = [1000, 5000, 60000];
const modes = ["ok", "cap", "confirm", "switch", "unknown"];
const month = (d: Date) => new Date(d.getTime() + 8 * 3600000).toISOString().slice(0, 7);

function parseConfig(input: unknown, now: Date) {
  if (!input || typeof input !== "object" || Array.isArray(input) ||
    Object.keys(input).some(key => !["scope", "mode", "intervalMs", "scheduledAt"].includes(key))) {
    throw new BadRequestException("仅允许预设模拟参数，不能指定真实群或消息");
  }
  const { scope, mode, intervalMs, scheduledAt } = input as Record<string, unknown>;
  if ((scope !== "AB" && scope !== "A" && scope !== "B") ||
      typeof mode !== "string" || !modes.includes(mode) ||
      typeof intervalMs !== "number" || !intervals.includes(intervalMs)) {
    throw new BadRequestException("请选择有效的模拟范围、场景和间隔");
  }
  let start = now;
  if (scheduledAt !== undefined) {
    if (typeof scheduledAt !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?(?:Z|[+-]\d\d:\d\d)$/.test(scheduledAt)) {
      throw new BadRequestException("请指定带时区的开始时间");
    }
    start = new Date(scheduledAt);
    if (!Number.isFinite(start.getTime()) || start <= now || start.getTime() > now.getTime() + 30 * 86400000) {
      throw new BadRequestException("定时开始时间应在未来 30 天内");
    }
  }
  if (month(start) !== month(new Date(start.getTime() + intervalMs * 31))) {
    throw new BadRequestException("预计会跨越北京时间自然月，请调整开始时间或间隔");
  }
  return { scope, mode, intervalMs, scheduledAt: start };
}

function publicJob({ id, status, mode, scope, intervalMs, scheduledAt, nextAt, round, note, entries, createdAt, updatedAt }: GuestAutomationSimulation) {
  return { id, status, mode, scope, intervalMs, scheduledAt, nextAt, round, note, entries, createdAt, updatedAt };
}

@Injectable()
export class GuestAutomationService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(GuestAutomationService.name);
  private timer?: NodeJS.Timeout;
  private busy = false;
  constructor(private readonly prisma: PrismaService) {}

  private get disabled() {
    return process.env.GUEST_AUTOMATION_SIMULATION_DISABLED === "true";
  }

  onModuleInit() {
    if (process.env.NODE_ENV === "test" || this.disabled) return;
    this.timer = setInterval(() => {
      void this.tick().catch(() => this.logger.error("模拟调度未完成，请检查独立模拟表和数据库连接"));
    }, 1000);
    this.timer.unref();
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  async list(createdById: string) {
    const jobs = await this.prisma.guestAutomationSimulation.findMany({
      where: { createdById }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 10
    });
    return { items: jobs.map(publicJob), disabled: this.disabled };
  }

  async create(createdById: string, input: unknown, now = new Date()) {
    if (this.disabled) throw new ServiceUnavailableException("云端模拟已暂停开放");
    const config = parseConfig(input, now);
    const scheduled = config.scheduledAt > now;
    try {
      const job = await this.prisma.guestAutomationSimulation.create({
        data: {
          ...config, createdById, activeKey: createdById,
          status: scheduled ? "SCHEDULED" : "RUNNING",
          nextAt: config.scheduledAt,
          note: scheduled ? "等待云端定时开始" : "等待云端执行首轮模拟"
        }
      });
      return publicJob(job);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        throw new ConflictException("当前账号已有未结束的模拟，请先查看或终止原任务");
      }
      throw error;
    }
  }

  async control(createdById: string, id: string, action: string, now = new Date()) {
    if (!["pause", "resume", "stop"].includes(action)) throw new BadRequestException("不支持的模拟操作");
    if (action === "resume" && this.disabled) throw new ServiceUnavailableException("云端模拟已暂停开放");
    const jobs = this.prisma.guestAutomationSimulation;
    const row = await jobs.findFirst({ where: { id, createdById } });
    if (!row) throw new NotFoundException("未找到模拟记录");
    if (!row.activeKey || (action === "pause" && !active.includes(row.status)) ||
        (action === "resume" && row.status !== "PAUSED")) {
      throw new ConflictException("状态已变化，请刷新后操作");
    }
    const scheduled = row.scheduledAt > now;
    const status = action === "stop" ? "STOPPED" : action === "pause" ? "PAUSED" : scheduled ? "SCHEDULED" : "RUNNING";
    const note = action === "stop" ? "已终止，保留模拟记录" : action === "pause" ? "已暂停" :
      scheduled ? "等待云端定时开始" : "已恢复云端模拟";
    const [changed] = await jobs.updateManyAndReturn({
      where: { id, createdById, version: row.version, status: row.status },
      data: {
        status, note, version: { increment: 1 },
        activeKey: action === "stop" ? null : createdById,
        nextAt: action === "stop" ? null : action === "pause" ? row.nextAt :
          new Date(Math.max(now.getTime(), row.scheduledAt.getTime(), row.nextAt?.getTime() ?? 0))
      }
    });
    if (!changed) throw new ConflictException("进度已变化，请刷新后操作");
    return publicJob(changed);
  }

  // The only write target is the simulation table. No adapter or external side effect runs before the version check.
  async tick(now = new Date()) {
    if (this.busy || this.disabled) return;
    this.busy = true;
    try {
      const jobs = this.prisma.guestAutomationSimulation;
      const due = await jobs.findMany({
        where: { status: { in: active }, nextAt: { lte: now } },
        orderBy: [{ nextAt: "asc" }, { id: "asc" }], take: 25
      });
      for (const job of due) {
        let data: Prisma.GuestAutomationSimulationUpdateManyMutationInput;
        if (month(now) !== month(job.scheduledAt)) {
          data = { status: "BLOCKED", note: "已跨北京时间自然月，请另开模拟", activeKey: null, nextAt: null };
        } else {
          try {
            const result = stepSimulation(job as SimConfig, job.entries as SimEntry[], now, job.id);
            const running = result.status === "RUNNING";
            data = {
              ...result, activeKey: running ? job.createdById : null,
              nextAt: running ? new Date(now.getTime() + job.intervalMs) : null
            };
          } catch {
            data = { status: "BLOCKED", note: "模拟记录校验异常，停止推进", activeKey: null, nextAt: null };
          }
        }
        await jobs.updateMany({
          where: { id: job.id, status: job.status, version: job.version },
          data: { ...data, version: { increment: 1 } }
        });
      }
    } finally {
      this.busy = false;
    }
  }
}
