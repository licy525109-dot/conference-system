import { pbkdf2Sync, randomBytes } from "node:crypto";
import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { AuditAction, Prisma } from "@prisma/client";
import { PrismaService } from "../prisma.service";
import { ADMIN_PERMISSION_CODES, ADMIN_PERMISSIONS, SUPER_ADMIN_ROLE_CODE } from "./admin-permissions";
import { CurrentAdmin } from "./current-admin";
import { SCOPED_ADMIN_PERMISSIONS, SCOPED_LIVE_BOARD_PERMISSIONS } from "./conference-scope";

const LIVE_BOARD_ROLES = [
  { code: "LIVE_BOARD_HOST", name: "现场看板 · 主持人", description: "查看授权会议的看板与主持手卡", permissions: ["live-board:view"] },
  { code: "LIVE_BOARD_TIME", name: "现场看板 · 计时举牌", description: "查看授权会议的看板并控制计时", permissions: ["live-board:view", "live-board:time"] },
  { code: "LIVE_BOARD_NOTES", name: "现场看板 · 金句编辑", description: "查看授权会议的看板并编辑金句", permissions: ["live-board:view", "live-board:notes"] },
  { code: "LIVE_BOARD_PPT", name: "现场看板 · PPT 播放", description: "查看授权会议的看板并操作 PPT 播放", permissions: ["live-board:view", "live-board:ppt"] },
  { code: "LIVE_BOARD_DIRECT", name: "现场看板 · 导演台", description: "管理授权会议的看板、计时、金句和 PPT 播放", permissions: ["live-board:view", "live-board:direct"] }
];

@Injectable()
export class AdminAccessService {
  constructor(private readonly prisma: PrismaService) {}

  // Polling the board must still read current account and role grants on every request.
  // Only coalesce synchronization of the static permission catalogue and built-in definitions.
  private catalogSync?: Promise<void>;
  private refreshCatalogAt = 0;

  async ensureBuiltInAccess(): Promise<void> {
    if (Date.now() < this.refreshCatalogAt) return;
    this.catalogSync ??= this.syncBuiltInAccess()
      .then(() => { this.refreshCatalogAt = Date.now() + 5 * 60_000; })
      .finally(() => { this.catalogSync = undefined; });
    return this.catalogSync;
  }

  private async syncBuiltInAccess(): Promise<void> {
    const prismaAny = this.prisma as PrismaService & {
      permission?: unknown;
      role?: unknown;
      rolePermission?: unknown;
    };
    if (!prismaAny.permission || !prismaAny.role || !prismaAny.rolePermission) {
      return;
    }

    for (const permission of ADMIN_PERMISSIONS) {
      await this.prisma.permission.upsert({
        where: { code: permission.code },
        update: {
          name: permission.name,
          group: permission.group
        },
        create: permission
      });
    }

    const role = await this.prisma.role.upsert({
      where: { code: SUPER_ADMIN_ROLE_CODE },
      update: {
        name: "超级管理员",
        description: "拥有后台全部权限",
        system: true,
        enabled: true
      },
      create: {
        code: SUPER_ADMIN_ROLE_CODE,
        name: "超级管理员",
        description: "拥有后台全部权限",
        system: true,
        enabled: true
      }
    });

    const permissions = await this.prisma.permission.findMany({
      where: { code: { in: [...ADMIN_PERMISSION_CODES] } },
      select: { id: true }
    });
    for (const permission of permissions) {
      await this.prisma.rolePermission.upsert({
        where: {
          roleId_permissionId: {
            roleId: role.id,
            permissionId: permission.id
          }
        },
        update: {},
        create: {
          roleId: role.id,
          permissionId: permission.id
        }
      });
    }

    const operatorPermissions = await this.prisma.permission.findMany({ where: { code: { in: SCOPED_ADMIN_PERMISSIONS.filter(code => code !== "registration:export") } }, select: { id: true } });
    // Seed mutable operator permissions atomically on creation, never during later authentication.
    await this.prisma.role.upsert({ where: { code: "CONFERENCE_OPERATOR" }, update: {}, create: {
      code: "CONFERENCE_OPERATOR", name: "会议运营人员", description: "配合指定会议授权使用，不包含收款配置、退款及全局用户权限", system: true, enabled: true,
      permissions: { create: operatorPermissions.map(permission => ({ permissionId: permission.id })) }
    } });

    const invitationPermissions = await this.prisma.permission.findMany({
      where: { code: { in: ["invitation:view", "invitation:content", "invitation:publish", "invitation:write"] } }, select: { id: true }
    });
    // Defaults apply once; subsequent logins must not undo a role administrator's changes.
    await this.prisma.role.upsert({ where: { code: "INVITATION_EDITOR" }, update: {}, create: {
      code: "INVITATION_EDITOR", name: "邀请函编辑人员", description: "编辑、发布已授权邀请函，并生成个人邀约；不含全局授权和公众号配置", system: true, enabled: true,
      permissions: { create: invitationPermissions.map(permission => ({ permissionId: permission.id })) }
    } });

    for (const { code, name, description, permissions: codes } of LIVE_BOARD_ROLES) {
      const grants = await this.prisma.permission.findMany({ where: { code: { in: codes } }, select: { id: true } });
      // Never modify an existing role with the same code or assign an account during sync.
      await this.prisma.role.upsert({
        where: { code }, update: {},
        create: { code, name, description, enabled: true, system: true,
          permissions: { create: grants.map(permission => ({ permissionId: permission.id })) } }
      });
    }
  }

  async getAdminPermissions(adminUserId: string): Promise<string[]> {
    try {
      await this.ensureBuiltInAccess();
      const admin = await this.prisma.adminUser.findUnique({
        where: { id: adminUserId },
        select: {
          roles: {
            where: {
              role: {
                enabled: true
              }
            },
            select: {
              role: {
                select: {
                  code: true,
                  permissions: {
                    select: {
                      permission: {
                        select: {
                          code: true
                        }
                      }
                    }
                  }
                }
              }
            }
          }
        }
      });

      if (!admin) {
        return [];
      }

      if (admin.roles.some((item) => item.role.code === SUPER_ADMIN_ROLE_CODE)) {
        return [...ADMIN_PERMISSION_CODES];
      }

      return Array.from(
        new Set(admin.roles.flatMap((item) => item.role.permissions.map((entry) => entry.permission.code)))
      );
    } catch {
      // Authorization data must fail closed. A database or migration problem
      // must never turn into an implicit super-admin session.
      return [];
    }
  }

  async listAccounts(): Promise<unknown> {
    await this.ensureBuiltInAccess();
    const items = await this.prisma.adminUser.findMany({
      orderBy: [{ createdAt: "desc" }],
      select: accountSelect
    });
    return ok({ items: items.map(formatAccount) });
  }

  async createAccount(input: unknown, admin: CurrentAdmin): Promise<unknown> {
    await this.ensureBuiltInAccess();
    const body = readObject(input);
    const username = readRequiredString(body, "username");
    const password = readRequiredString(body, "password");
    const displayName = readOptionalString(body, "displayName");
    const enabled = readOptionalBoolean(body, "enabled") ?? true;
    const roleIds = readStringArray(body.roleIds);
    const scope = await this.parseConferenceScope(body, true);
    const externalBoardIds = await this.parseExternalBoardGrants(body) ?? [];
    const invitationIds = await this.parseInvitationGrants(body);

    const account = await catchUniqueConstraint(
      this.prisma.adminUser.create({
        data: {
          username,
          passwordHash: hashPassword(password),
          displayName,
          enabled,
          conferenceScopeMode: scope!.mode,
          conferenceGrants: { create: scope!.ids.map(conferenceId => ({ conferenceId })) },
          externalBoardGrants: { create: externalBoardIds.map(externalBoardId => ({ externalBoardId })) },
          invitationCampaigns: { create: (invitationIds ?? []).map(campaignId => ({ campaignId })) },
          roles: {
            create: roleIds.map((roleId) => ({ roleId }))
          }
        },
        select: accountSelect
      }),
      "用户名已存在"
    );

    await this.writeAudit(admin, AuditAction.CREATE, "AdminUser", account.id, "Create admin account", { username, externalBoardIds, invitationCampaignIds: invitationIds ?? [] });
    return ok(formatAccount(account));
  }

  async updateAccount(id: string, input: unknown, admin: CurrentAdmin): Promise<unknown> {
    await this.ensureBuiltInAccess();
    const body = readObject(input);
    const roleIds = typeof body.roleIds === "undefined" ? undefined : readStringArray(body.roleIds);
    const scope = await this.parseConferenceScope(body, false);
    const externalBoardIds = await this.parseExternalBoardGrants(body);
    const invitationIds = await this.parseInvitationGrants(body);
    if (id === admin.id && scope?.mode === "ASSIGNED") throw new BadRequestException("不能将当前登录账号改为会议授权账号");
    const data: Prisma.AdminUserUpdateInput = {
      ...(typeof body.displayName !== "undefined" ? { displayName: readNullableString(body.displayName) } : {}),
      ...(typeof body.enabled !== "undefined" ? { enabled: readRequiredBoolean(body.enabled, "enabled") } : {}),
      ...(typeof body.password === "string" && body.password.trim().length > 0
        ? { passwordHash: hashPassword(body.password.trim()) }
        : {})
    };

    const account = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.adminUser.findUnique({ where: { id }, select: { id: true, username: true } });
      if (!existing) {
        throw new NotFoundException("Admin account not found");
      }

      if (roleIds) {
        await tx.adminUserRole.deleteMany({ where: { adminUserId: id } });
      }
      if (externalBoardIds !== null) await tx.adminExternalBoardGrant.deleteMany({ where: { adminUserId: id } });
      if (scope) await tx.adminConferenceGrant.deleteMany({ where: { adminUserId: id } });
      if (invitationIds) await tx.invitationCampaignMember.deleteMany({ where: { adminId: id } });

      return tx.adminUser.update({
        where: { id },
        data: {
          ...data,
          ...(externalBoardIds !== null ? {
            externalBoardGrants: { create: externalBoardIds.map(externalBoardId => ({ externalBoardId })) }
          } : {}),
          ...(invitationIds ? { invitationCampaigns: { create: invitationIds.map(campaignId => ({ campaignId })) } } : {}),
          ...(scope ? { conferenceScopeMode: scope.mode, conferenceGrants: { create: scope.ids.map(conferenceId => ({ conferenceId })) } } : {}),
          ...(roleIds
            ? {
                roles: {
                  create: roleIds.map((roleId) => ({ roleId }))
                }
              }
            : {})
        },
        select: accountSelect
      });
    });

    await this.writeAudit(admin, AuditAction.UPDATE, "AdminUser", account.id, "Update admin account", {
      username: account.username,
      ...(externalBoardIds !== null ? { externalBoardIds } : {}),
      ...(invitationIds ? { invitationCampaignIds: invitationIds } : {}),
      ...(scope ? { conferenceScopeMode: scope.mode, conferenceIds: scope.ids } : {})
    });
    return ok(formatAccount(account));
  }

  async listPermissions(): Promise<unknown> {
    await this.ensureBuiltInAccess();
    const items = await this.prisma.permission.findMany({
      orderBy: [{ group: "asc" }, { code: "asc" }],
      select: {
        id: true,
        code: true,
        name: true,
        description: true,
        group: true
      }
    });
    return ok({ items });
  }

  async externalBoardOptions() {
    const items = await this.prisma.externalBoardMeeting.findMany({
      select: externalBoardOptionSelect, orderBy: [{ createdAt: "desc" }, { id: "asc" }]
    });
    return ok({ items });
  }

  private async parseExternalBoardGrants(body: Record<string, unknown>) {
    // A client editing other account fields must not revoke an unrelated grant.
    if (body.externalBoardIds === undefined) return null;
    const ids = [...new Set(readStringArray(body.externalBoardIds))];
    if (ids.length > 1000) throw new BadRequestException("授权外部会议看板数量超出限制");
    if (ids.length && await this.prisma.externalBoardMeeting.count({ where: { id: { in: ids } } }) !== ids.length) {
      throw new BadRequestException("部分外部会议看板不存在，请刷新列表后重新选择");
    }
    return ids;
  }

  async invitationOptions() {
    const items = await this.prisma.invitationCampaign.findMany({
      select: campaignGrantSelect, orderBy: [{ updatedAt: "desc" }, { id: "asc" }]
    });
    return ok({ items: items.map(formatCampaignGrant) });
  }

  private async parseInvitationGrants(body: Record<string, unknown>) {
    if (body.invitationCampaignIds === undefined) return null;
    const ids = [...new Set(readStringArray(body.invitationCampaignIds))];
    if (ids.length > 1000) throw new BadRequestException("授权邀请函数量超出限制");
    if (ids.length && await this.prisma.invitationCampaign.count({ where: { id: { in: ids } } }) !== ids.length) {
      throw new BadRequestException("部分邀请函不存在，请刷新列表后重新选择");
    }
    return ids;
  }

  private async parseConferenceScope(body: Record<string, unknown>, creating: boolean) {
    if (!creating && body.conferenceScopeMode === undefined && body.conferenceIds === undefined) return null;
    const mode = body.conferenceScopeMode ?? (creating ? "ASSIGNED" : undefined);
    if (mode !== "ALL" && mode !== "ASSIGNED") throw new BadRequestException("请选择全部会议或指定会议权限范围");
    if (body.conferenceIds !== undefined && (!Array.isArray(body.conferenceIds) || body.conferenceIds.some(id => typeof id !== "string" || !id.trim()))) throw new BadRequestException("授权会议列表无效");
    const ids = mode === "ALL" ? [] : Array.from(new Set(readStringArray(body.conferenceIds)));
    if (ids.length > 1000) throw new BadRequestException("授权会议数量超出限制");
    if (ids.length && await this.prisma.conference.count({ where: { id: { in: ids } } }) !== ids.length) throw new BadRequestException("部分授权会议不存在");
    return { mode, ids };
  }

  async listRoles(): Promise<unknown> {
    await this.ensureBuiltInAccess();
    const items = await this.prisma.role.findMany({
      orderBy: [{ system: "desc" }, { createdAt: "asc" }],
      select: roleSelect
    });
    return ok({ items: items.map(formatRole) });
  }

  private async rolePermissionIds(input: unknown): Promise<string[]> {
    const ids = new Set(readStringArray(input));
    if (!ids.size) return [];
    const board = await this.prisma.permission.findMany({
      where: { code: { in: SCOPED_LIVE_BOARD_PERMISSIONS } }, select: { id: true, code: true }
    });
    if (board.some(p => ids.has(p.id))) {
      const view = board.find(p => p.code === "live-board:view");
      if (!view) throw new BadRequestException("看板权限未初始化，请稍后重试");
      ids.add(view.id);
    }
    return [...ids];
  }

  async createRole(input: unknown, admin: CurrentAdmin): Promise<unknown> {
    await this.ensureBuiltInAccess();
    const body = readObject(input);
    const code = readRequiredString(body, "code");
    const name = readRequiredString(body, "name");
    const description = readOptionalString(body, "description");
    const enabled = readOptionalBoolean(body, "enabled") ?? true;
    const permissionIds = await this.rolePermissionIds(body.permissionIds);
    const role = await catchUniqueConstraint(
      this.prisma.role.create({
        data: {
          code,
          name,
          description,
          enabled,
          permissions: {
            create: permissionIds.map((permissionId) => ({ permissionId }))
          }
        },
        select: roleSelect
      }),
      "角色编码已存在"
    );

    await this.writeAudit(admin, AuditAction.CREATE, "Role", role.id, "Create role", { code });
    return ok(formatRole(role));
  }

  async updateRole(id: string, input: unknown, admin: CurrentAdmin): Promise<unknown> {
    await this.ensureBuiltInAccess();
    const body = readObject(input);
    const permissionIds = typeof body.permissionIds === "undefined" ? undefined : await this.rolePermissionIds(body.permissionIds);
    const role = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.role.findUnique({ where: { id }, select: { id: true, system: true, code: true } });
      if (!existing) {
        throw new NotFoundException("Role not found");
      }
      if (existing.system && LIVE_BOARD_ROLES.some(role => role.code === existing.code)) {
        throw new BadRequestException("内置看板岗位的权限固定，需要组合权限请创建自定义角色");
      }
      if (existing.system && (typeof body.code !== "undefined" || typeof body.enabled !== "undefined")) {
        throw new BadRequestException("系统角色不允许修改编码或停用");
      }
      if (permissionIds) {
        await tx.rolePermission.deleteMany({ where: { roleId: id } });
      }
      return catchUniqueConstraint(
        tx.role.update({
          where: { id },
          data: {
            ...(typeof body.code !== "undefined" ? { code: readRequiredString(body, "code") } : {}),
            ...(typeof body.name !== "undefined" ? { name: readRequiredString(body, "name") } : {}),
            ...(typeof body.description !== "undefined" ? { description: readNullableString(body.description) } : {}),
            ...(typeof body.enabled !== "undefined" ? { enabled: readRequiredBoolean(body.enabled, "enabled") } : {}),
            ...(permissionIds
              ? {
                  permissions: {
                    create: permissionIds.map((permissionId) => ({ permissionId }))
                  }
                }
              : {})
          },
          select: roleSelect
        }),
        "角色编码已存在"
      );
    });

    await this.writeAudit(admin, AuditAction.UPDATE, "Role", role.id, "Update role", { code: role.code });
    return ok(formatRole(role));
  }

  private async writeAudit(
    admin: CurrentAdmin,
    action: AuditAction,
    entityType: string,
    entityId: string,
    summary: string,
    metadataJson?: Prisma.InputJsonObject
  ): Promise<void> {
    await this.prisma.auditLog.create({
      data: {
        adminUserId: admin.id,
        action,
        entityType,
        entityId,
        summary,
        metadataJson
      }
    });
  }
}

const campaignGrantSelect = {
  id: true, conferenceId: true, draftJson: true, conference: { select: { title: true } }
} satisfies Prisma.InvitationCampaignSelect;

function formatCampaignGrant(campaign: Prisma.InvitationCampaignGetPayload<{ select: typeof campaignGrantSelect }>) {
  const draft = campaign.draftJson;
  return { id: campaign.id, conferenceId: campaign.conferenceId,
    title: isRecord(draft) && typeof draft.title === "string" && draft.title.trim()
      ? draft.title.trim() : campaign.conference?.title || "未命名邀请函" };
}

const externalBoardOptionSelect = { id: true, title: true } satisfies Prisma.ExternalBoardMeetingSelect;

const accountSelect = {
  id: true,
  username: true,
  displayName: true,
  enabled: true,
  conferenceScopeMode: true,
  conferenceGrants: { select: { conferenceId: true, conference: { select: { title: true } } } },
  externalBoardGrants: { select: { externalBoard: { select: externalBoardOptionSelect } } },
  invitationCampaigns: { select: { campaign: { select: campaignGrantSelect } } },
  createdAt: true,
  updatedAt: true,
  roles: {
    select: {
      role: {
        select: {
          id: true,
          code: true,
          name: true
        }
      }
    }
  }
} satisfies Prisma.AdminUserSelect;

const roleSelect = {
  id: true,
  code: true,
  name: true,
  description: true,
  system: true,
  enabled: true,
  createdAt: true,
  updatedAt: true,
  permissions: {
    select: {
      permission: {
        select: {
          id: true,
          code: true,
          name: true,
          group: true
        }
      }
    }
  }
} satisfies Prisma.RoleSelect;

function formatAccount(account: Prisma.AdminUserGetPayload<{ select: typeof accountSelect }>) {
  const { externalBoardGrants, ...fields } = account;
  const externalBoards = (externalBoardGrants ?? []).map(item => item.externalBoard);
  return {
    ...fields,
    externalBoards,
    externalBoardIds: externalBoards.map(item => item.id),
    roles: account.roles.map((item) => item.role),
    invitationCampaigns: (account.invitationCampaigns ?? []).map(item => formatCampaignGrant(item.campaign)),
    invitationCampaignIds: (account.invitationCampaigns ?? []).map(item => item.campaign.id),
    conferenceIds: account.conferenceGrants?.map(item => item.conferenceId) ?? [],
    createdAt: account.createdAt.toISOString(),
    updatedAt: account.updatedAt.toISOString()
  };
}

function formatRole(role: Prisma.RoleGetPayload<{ select: typeof roleSelect }>) {
  return {
    ...role,
    permissions: role.permissions.map((item) => item.permission),
    createdAt: role.createdAt.toISOString(),
    updatedAt: role.updatedAt.toISOString()
  };
}

function ok<TData>(data: TData) {
  return {
    code: "OK" as const,
    message: "ok",
    data
  };
}

function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  const iterations = 120_000;
  const digest = "sha512";
  const hash = pbkdf2Sync(password, salt, iterations, 64, digest).toString("hex");
  return `pbkdf2$${digest}$${iterations}$${salt}$${hash}`;
}

async function catchUniqueConstraint<T>(promise: Promise<T>, message: string): Promise<T> {
  try {
    return await promise;
  } catch (error) {
    if (isRecord(error) && error.code === "P2002") {
      throw new ConflictException(message);
    }
    throw error;
  }
}

function readObject(input: unknown): Record<string, unknown> {
  if (!isRecord(input)) {
    throw new BadRequestException("Request body must be a JSON object");
  }
  return input;
}

function readRequiredString(input: Record<string, unknown>, field: string): string {
  const value = input[field];
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new BadRequestException(`${field} is required`);
  }
  return value.trim();
}

function readOptionalString(input: Record<string, unknown>, field: string): string | null {
  return typeof input[field] === "string" && input[field].trim().length > 0 ? input[field].trim() : null;
}

function readNullableString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

function readOptionalBoolean(input: Record<string, unknown>, field: string): boolean | undefined {
  return typeof input[field] === "boolean" ? input[field] : undefined;
}

function readRequiredBoolean(value: unknown, field: string): boolean {
  if (typeof value !== "boolean") {
    throw new BadRequestException(`${field} must be a boolean`);
  }
  return value;
}

function readStringArray(value: unknown): string[] {
  if (typeof value === "undefined") {
    return [];
  }
  if (!Array.isArray(value) || !value.every((item) => typeof item === "string" && item.trim().length > 0)) {
    throw new BadRequestException("Expected a string array");
  }
  return value.map((item) => item.trim());
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
