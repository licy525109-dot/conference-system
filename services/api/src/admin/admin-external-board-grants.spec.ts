import "reflect-metadata";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { BadRequestException } from "@nestjs/common";
import { PrismaService } from "../prisma.service";
import { AdminAccessService } from "./admin-access.service";
import type { CurrentAdmin } from "./current-admin";

const manager: CurrentAdmin = { id: "manager", username: "manager", displayName: null,
  conferenceScopeMode: "ALL", permissions: ["system:account"] };
const choices = [{ id: "annual", title: "年会" }, { id: "spring", title: "春季会议" }];

test("external board choices and account grants contain IDs and titles only, without enrollment grants", async () => {
  const { access, state } = fixture();
  assert.deepEqual((await access.externalBoardOptions()).data.items, choices);
  const created = await access.createAccount({
    username: "host", password: randomBytes(20).toString("hex"), roleIds: ["board-host"],
    externalBoardIds: [" annual ", "annual"]
  }, manager) as { data: Record<string, unknown> };
  assert.equal(created.data.conferenceScopeMode, "ASSIGNED");
  assert.deepEqual(created.data.conferenceIds, []);
  assert.deepEqual(created.data.invitationCampaignIds, []);
  assert.deepEqual(created.data.externalBoardIds, ["annual"]);
  assert.deepEqual(created.data.externalBoards, [choices[0]]);
  assert.equal("externalBoardGrants" in created.data, false);
  assert.deepEqual(state.lastData.conferenceGrants, { create: [] });
  assert.deepEqual(state.lastData.invitationCampaigns, { create: [] });
  assert.deepEqual(state.lastData.roles, { create: [{ roleId: "board-host" }] });
  const list = await access.listAccounts() as { data: { items: Record<string, unknown>[] } };
  assert.deepEqual(list.data.items[0].externalBoardIds, ["annual"]);
  assert.deepEqual(list.data.items[0].externalBoards, [choices[0]]);
});

test("external boards are replaced independently, retained on legacy saves, and explicitly revoked", async () => {
  const { access, state } = fixture();
  await access.updateAccount("host", { externalBoardIds: ["spring", "spring"] }, manager);
  assert.deepEqual(state.lastData, { externalBoardGrants: { create: [{ externalBoardId: "spring" }] } });
  assert.deepEqual(state.ids, ["spring"]);
  await access.updateAccount("host", { displayName: "主持人" }, manager);
  assert.deepEqual(state.lastData, { displayName: "主持人" });
  assert.deepEqual(state.ids, ["spring"]);
  await access.updateAccount("host", { externalBoardIds: [] }, manager);
  assert.deepEqual(state.ids, []);
  assert.deepEqual(state.audit.externalBoardIds, []);
});

test("invalid board grants leave previous assignments intact and a failed replacement rolls back", async () => {
  const { access, state } = fixture();
  for (const externalBoardIds of [null, "annual", [""], [1], ["external:annual"], ["annual", "missing"],
    Array.from({ length: 1001 }, (_, i) => String(i))]) {
    await assert.rejects(() => access.updateAccount("host", { externalBoardIds }, manager), BadRequestException);
  }
  assert.equal(state.deletes, 0);
  state.fail = true;
  await assert.rejects(() => access.updateAccount("host", { externalBoardIds: ["spring"] }, manager), /write failed/);
  assert.equal(state.deletes, 1);
  assert.deepEqual(state.ids, ["annual"]);
});

function fixture() {
  const state = { ids: ["annual"], deletes: 0, fail: false,
    lastData: {} as Record<string, unknown>, audit: {} as Record<string, unknown> };
  function account() {
    return {
      id: "host", username: "host", enabled: true, roles: [], conferenceScopeMode: "ASSIGNED",
      externalBoardGrants: state.ids.map(id => ({ externalBoard: choices.find(item => item.id === id) })),
      conferenceGrants: [], invitationCampaigns: [], createdAt: new Date(), updatedAt: new Date()
    };
  }
  function save({ data }: { data: Record<string, unknown> & { externalBoardGrants?: { create: { externalBoardId: string }[] } } }) {
    if (state.fail) throw new Error("write failed");
    state.lastData = data;
    if (data.externalBoardGrants) state.ids = data.externalBoardGrants.create.map(item => item.externalBoardId);
    return account();
  }
  const prisma = {
    externalBoardMeeting: {
      findMany: async ({ select }: { select: unknown }) => {
        assert.deepEqual(select, { id: true, title: true });
        return choices;
      },
      count: async ({ where }: { where: { id: { in: string[] } } }) => choices.filter(item => where.id.in.includes(item.id)).length
    },
    adminUser: {
      findUnique: async () => account(),
      findMany: async ({ select }: { select: { externalBoardGrants: unknown } }) => {
        assert.deepEqual(select.externalBoardGrants, { select: { externalBoard: { select: { id: true, title: true } } } });
        return [account()];
      },
      create: async (args: Parameters<typeof save>[0]) => save(args),
      update: async (args: Parameters<typeof save>[0]) => save(args)
    },
    adminExternalBoardGrant: {
      deleteMany: async ({ where }: { where: unknown }) => {
        assert.deepEqual(where, { adminUserId: "host" });
        state.deletes++;
        state.ids = [];
      }
    },
    auditLog: { create: async ({ data }: { data: { metadataJson: Record<string, unknown> } }) => { state.audit = data.metadataJson; } },
    async $transaction<T>(work: (tx: unknown) => Promise<T>): Promise<T> {
      const previous = state.ids;
      try { return await work(this); }
      catch (cause) { state.ids = previous; throw cause; }
    }
  };
  return { access: new AdminAccessService(prisma as unknown as PrismaService), state };
}
