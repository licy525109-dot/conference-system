import "reflect-metadata";
import assert from "node:assert/strict";
import { pbkdf2Sync, randomBytes } from "node:crypto";
import { describe, it } from "node:test";
import { PrismaService } from "../prisma.service";
import { AdminAccessService } from "./admin-access.service";
import { AdminAuthService } from "./admin-auth.service";
import { SCOPED_ADMIN_PERMISSIONS } from "./conference-scope";
import { CurrentAdmin } from "./current-admin";
import { signJwt } from "../auth/jwt";

describe("AdminAccessService authorization hardening", () => {
  it("seeds built-in access definitions without granting super-admin to every account", async () => {
    let adminRoleWrites = 0;
    const prisma = {
      permission: {
        upsert: async () => ({}),
        findMany: async () => [{ id: "permission-1" }]
      },
      role: {
        upsert: async () => ({ id: "role-super" })
      },
      rolePermission: {
        upsert: async () => ({})
      },
      adminUserRole: {
        upsert: async () => {
          adminRoleWrites += 1;
          return {};
        }
      },
      adminUser: {
        findMany: async () => [{ id: "admin-1" }, { id: "admin-2" }]
      }
    } as unknown as PrismaService;

    await new AdminAccessService(prisma).ensureBuiltInAccess();

    assert.equal(adminRoleWrites, 0);
  });

  it("fails closed when role data cannot be read", async () => {
    const prisma = {
      permission: { upsert: async () => ({}), findMany: async () => [] },
      role: { upsert: async () => ({ id: "role-super" }) },
      rolePermission: { upsert: async () => ({}) },
      adminUserRole: {},
      adminUser: {
        findUnique: async () => {
          throw new Error("database unavailable");
        }
      }
    } as unknown as PrismaService;

    const permissions = await new AdminAccessService(prisma).getAdminPermissions("admin-1");

    assert.deepEqual(permissions, []);
  });

  it("returns only permissions assigned through enabled roles", async () => {
    const prisma = {
      permission: { upsert: async () => ({}), findMany: async () => [] },
      role: { upsert: async () => ({ id: "role-super" }) },
      rolePermission: { upsert: async () => ({}) },
      adminUserRole: {},
      adminUser: {
        findUnique: async () => ({
          roles: [
            {
              role: {
                code: "operator",
                permissions: [
                  { permission: { code: "registration:view" } },
                  { permission: { code: "registration:view" } },
                  { permission: { code: "registration:write" } }
                ]
              }
            }
          ]
        })
      }
    } as unknown as PrismaService;

    const permissions = await new AdminAccessService(prisma).getAdminPermissions("admin-1");

    assert.deepEqual(permissions, ["registration:view", "registration:write"]);
  });

  it("seeds the operator defaults only on first creation and excludes export", async () => {
    const { access, operator, operatorCreates } = roleFixture();
    await access.ensureBuiltInAccess();
    assert.deepEqual([...operator().permissionIds].sort(), SCOPED_ADMIN_PERMISSIONS.filter(code => code !== "registration:export").sort());
    await access.ensureBuiltInAccess();
    await access.getAdminPermissions("scoped-admin");
    assert.equal(operatorCreates(), 1);
  });

  it("seeds isolated board presets without adding them to existing accounts", async () => {
    const { access, roles, operator } = roleFixture();
    await access.ensureBuiltInAccess();
    for (const [code, extra] of [
      ["LIVE_BOARD_HOST", ""], ["LIVE_BOARD_DIRECT", "live-board:direct"],
      ["LIVE_BOARD_TIME", "live-board:time"], ["LIVE_BOARD_NOTES", "live-board:notes"],
      ["LIVE_BOARD_PPT", "live-board:ppt"]
    ]) {
      const role = roles.get(code)!;
      assert.deepEqual([...role.permissionIds].sort(), ["live-board:view", extra].filter(Boolean).sort());
      await assert.rejects(access.updateRole(role.id, { permissionIds: ["conference:write"] }, roleEditor), /固定/);
    }
    assert.equal(roles.get("LIVE_BOARD_PPT")!.name, "现场看板 · PPT 播放");
    assert.ok(![...operator().permissionIds].some(code => code.startsWith("live-board:")));
    assert.ok(!(await access.getAdminPermissions("scoped-admin")).includes("live-board:view"));
  });

  it("does not take ownership of a pre-existing role when its code matches a board preset", async () => {
    const { access, roles, prisma } = roleFixture();
    await access.ensureBuiltInAccess();
    for (const code of ["LIVE_BOARD_HOST", "LIVE_BOARD_PPT"]) {
      const custom = roles.get(code)!;
      custom.system = false;
      custom.permissionIds = new Set(["conference:view"]);
      await new AdminAccessService(prisma).ensureBuiltInAccess();
      assert.equal(custom.system, false);
      assert.deepEqual([...custom.permissionIds], ["conference:view"]);
    }
  });

  it("adds board view to action grants and re-reads changed permissions for an assigned login", async context => {
    const previous = process.env.JWT_SECRET;
    process.env.JWT_SECRET = randomBytes(32).toString("hex");
    context.after(() => {
      if (previous === undefined) delete process.env.JWT_SECRET;
      else process.env.JWT_SECRET = previous;
    });
    const password = randomBytes(16).toString("hex");
    const salt = randomBytes(16).toString("hex");
    const { access, operator, prisma } = roleFixture("pbkdf2$sha512$1000$" + salt + "$" +
      pbkdf2Sync(password, salt, 1000, 64, "sha512").toString("hex"));
    const auth = new AdminAuthService(prisma, access);
    await access.ensureBuiltInAccess();
    await access.updateRole(operator().id, { permissionIds: ["live-board:time", "finance:view"] }, roleEditor);
    const { data } = await auth.login({ username: "operator", password });
    assert.equal(data.admin.conferenceScopeMode, "ASSIGNED");
    assert.deepEqual(data.admin.conferenceIds, ["conference-owned"]);
    assert.deepEqual(data.admin.permissions?.sort(), ["live-board:time", "live-board:view"]);
    for (const code of ["live-board:direct", "live-board:notes", "live-board:ppt"]) {
      await access.updateRole(operator().id, { permissionIds: [code, code] }, roleEditor);
      assert.deepEqual((await auth.getCurrentAdminFromToken(data.token)).permissions?.sort(), [code, "live-board:view"]);
    }
    await access.updateRole(operator().id, { permissionIds: [] }, roleEditor);
    assert.deepEqual((await auth.getCurrentAdminFromToken(data.token)).permissions, []);
  });

  it("coalesces concurrent catalogue refreshes and retries failed synchronization", async () => {
    const { access, prisma } = roleFixture();
    let attempts = 0;
    const upsert = prisma.permission.upsert;
    Object.assign(prisma.permission, { upsert: async (args: Parameters<typeof upsert>[0]) => {
      if (++attempts === 1) throw new Error("catalogue unavailable");
      return upsert(args);
    } });
    await assert.rejects(access.ensureBuiltInAccess(), /unavailable/);
    await Promise.all([access.ensureBuiltInAccess(), access.ensureBuiltInAccess()]);
    const after = attempts;
    await access.getAdminPermissions("scoped-admin");
    assert.equal(attempts, after);
    assert.ok(after > 1);
  });

  it("preserves role permission revocation across repeated real token hydration", async () => {
    const { access, prisma, operator, operatorCreates } = roleFixture();
    await access.ensureBuiltInAccess();
    await access.updateRole(operator().id, { permissionIds: ["conference:view"] }, roleEditor);
    assert.deepEqual(await access.getAdminPermissions("scoped-admin"), ["conference:view"]);
    const previous = process.env.JWT_SECRET;
    const secret = randomBytes(32).toString("hex");
    process.env.JWT_SECRET = secret;
    try {
      const now = Math.floor(Date.now() / 1000);
      const token = signJwt({ sub: "scoped-admin", openid: null, type: "admin", iat: now, exp: now + 60 }, secret);
      for (let attempt = 0; attempt < 3; attempt++) {
        const current = await new AdminAuthService(prisma, access).getCurrentAdminFromToken(token);
        assert.deepEqual(current.permissions, ["conference:view"]);
        assert.equal(current.conferenceScopeMode, "ASSIGNED");
        assert.deepEqual(current.conferenceIds, ["conference-owned"]);
      }
    } finally {
      if (previous === undefined) delete process.env.JWT_SECRET;
      else process.env.JWT_SECRET = previous;
    }
    assert.equal(operatorCreates(), 1);
    assert.deepEqual([...operator().permissionIds], ["conference:view"]);
  });

  it("preserves an explicitly empty permission set without regranting writes", async () => {
    const { access, operator } = roleFixture();
    await access.ensureBuiltInAccess();
    await access.updateRole(operator().id, { permissionIds: [] }, roleEditor);
    assert.deepEqual(await access.getAdminPermissions("scoped-admin"), []);
    assert.deepEqual([...operator().permissionIds], []);
  });

  it("seeds an invitation editor without global access and preserves later permission changes", async () => {
    const { access, invitationEditor } = roleFixture();
    await access.ensureBuiltInAccess();
    assert.deepEqual([...invitationEditor().permissionIds].sort(), ["invitation:content", "invitation:publish", "invitation:view", "invitation:write"]);
    await access.updateRole(invitationEditor().id, { permissionIds: ["invitation:view", "invitation:content"] }, roleEditor);
    await access.ensureBuiltInAccess();
    assert.deepEqual([...invitationEditor().permissionIds].sort(), ["invitation:content", "invitation:view"]);
  });

  it("preserves explicit export grants and operator metadata across initialization", async () => {
    const { access, operator } = roleFixture();
    await access.ensureBuiltInAccess();
    await access.updateRole(operator().id, { name: "Custom operator", permissionIds: ["registration:view", "registration:export"] }, roleEditor);
    await access.ensureBuiltInAccess();
    assert.equal(operator().name, "Custom operator");
    assert.deepEqual((await access.getAdminPermissions("scoped-admin")).sort(), ["registration:export", "registration:view"]);
    operator().enabled = false;
    assert.deepEqual(await access.getAdminPermissions("scoped-admin"), []);
    assert.equal(operator().enabled, false);
  });
});

const roleEditor: CurrentAdmin = { id: "main-admin", username: "main", displayName: null,
  permissions: ["*"], conferenceScopeMode: "ALL", conferenceIds: [] };
type StoredRole = { id: string; code: string; name: string; description: string | null;
  system: boolean; enabled: boolean; createdAt: Date; updatedAt: Date; permissionIds: Set<string> };
type RolePatch = Partial<Omit<StoredRole, "permissionIds">> & { permissions?: { create: Array<{ permissionId: string }> } };

function roleFixture(passwordHash = "") {
  const roles = new Map<string, StoredRole>();
  const permissions = new Map<string, { id: string; code: string; name: string; group: string }>();
  let createdOperators = 0;
  const apply = (role: StoredRole, patch: RolePatch) => {
    const { permissions: nested, ...fields } = patch;
    Object.assign(role, fields);
    for (const item of nested?.create ?? []) role.permissionIds.add(item.permissionId);
    return role;
  };
  const formatted = (role: StoredRole) => ({ ...role,
    permissions: [...role.permissionIds].map(id => ({ permission: permissions.get(id)! })) });
  const byId = (id: string) => [...roles.values()].find(role => role.id === id)!;
  const db = {
    permission: {
      upsert: async ({ create }: { create: { code: string; name: string; group: string } }) => {
        const permission = { ...create, id: create.code };
        permissions.set(create.code, permission);
        return permission;
      },
      findMany: async ({ where }: { where: { code: { in: string[] } } }) => where.code.in.map(code => permissions.get(code)!)
    },
    role: {
      upsert: async ({ where, create, update }: { where: { code: string }; create: RolePatch; update: RolePatch }) => {
        let role = roles.get(where.code);
        if (!role) {
          role = apply({ id: `role-${where.code}`, code: where.code, name: "", description: null,
            enabled: true, system: true, createdAt: new Date(), updatedAt: new Date(), permissionIds: new Set() }, create);
          roles.set(where.code, role);
          if (where.code === "CONFERENCE_OPERATOR") createdOperators++;
        } else apply(role, update);
        return formatted(role);
      },
      findUnique: async ({ where }: { where: { id: string } }) => formatted(byId(where.id)),
      update: async ({ where, data }: { where: { id: string }; data: RolePatch }) => formatted(apply(byId(where.id), data))
    },
    rolePermission: {
      upsert: async ({ create }: { create: { roleId: string; permissionId: string } }) => {
        byId(create.roleId).permissionIds.add(create.permissionId);
        return {};
      },
      deleteMany: async ({ where }: { where: { roleId: string } }) => { byId(where.roleId).permissionIds.clear(); return {}; }
    },
    adminUser: { findUnique: async () => ({ id: "scoped-admin", passwordHash, username: "operator", displayName: null, enabled: true,
      conferenceScopeMode: "ASSIGNED", conferenceGrants: [{ conferenceId: "conference-owned" }],
      roles: [...roles.values()].filter(role => role.code === "CONFERENCE_OPERATOR" && role.enabled).map(role => ({ role: formatted(role) })) }) },
    auditLog: { create: async () => ({}) },
    $transaction: async (callback: (tx: unknown) => Promise<unknown>) => callback(db)
  };
  const prisma = db as unknown as PrismaService;
  return { prisma, roles, access: new AdminAccessService(prisma), operator: () => roles.get("CONFERENCE_OPERATOR")!, invitationEditor: () => roles.get("INVITATION_EDITOR")!, operatorCreates: () => createdOperators };
}
