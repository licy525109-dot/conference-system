import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BadRequestException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../prisma.service";
import { getGuestAutomationOverview } from "./services/guest-automation-overview";

function setup() {
  const queries: Prisma.ConferenceFindManyArgs[] = [];
  const db = {
    $transaction: (operations: Promise<unknown>[]) => Promise.all(operations),
    conference: {
      findMany: async (args: Prisma.ConferenceFindManyArgs) => {
        queries.push(args);
        return [
          { id: "a", title: "年会", _count: { wecomCustomerGroups: 3, customerGroupTasks: 5 }, extra: "不可返回" },
          { id: "b", title: "年会分场", _count: { wecomCustomerGroups: 0, customerGroupTasks: 0 } }
        ];
      },
      count: async (args: Prisma.ConferenceCountArgs) => {
        assert.deepEqual(args.where, queries[0].where);
        return 25;
      }
    }
  };
  return { prisma: db as unknown as PrismaService, queries };
}

describe("guest automation conference overview", () => {
  it("returns a bounded list, full match count and no guest or provider data", async () => {
    const { prisma, queries } = setup();
    assert.deepEqual(await getGuestAutomationOverview(prisma, "  年会  "), {
      items: [
        { id: "a", title: "年会", groups: 3, plans: 5 },
        { id: "b", title: "年会分场", groups: 0, plans: 0 }
      ],
      total: 25
    });
    const [query] = queries;
    assert.deepEqual(query.where, { title: { contains: "年会", mode: "insensitive" } });
    assert.deepEqual(query.orderBy, [{ startsAt: "desc" }, { id: "desc" }]);
    assert.equal(query.take, 20);
    assert.deepEqual(query.select, {
      id: true,
      title: true,
      _count: {
        select: {
          wecomCustomerGroups: {
            where: {
              enabled: true,
              status: "ACTIVE",
              guestRoles: { isEmpty: false },
              guestName: { not: "" },
              chatId: { not: "" },
              ownerUserId: { not: "" },
              OR: [
                { guestAttendeeId: null },
                { guestAttendee: { checkInStatus: { not: "CANCELLED" }, registration: { status: "CONFIRMED" } } }
              ]
            }
          },
          customerGroupTasks: { where: { guestPlan: { not: Prisma.AnyNull } } }
        }
      }
    });
  });

  it("accepts an empty search and treats LIKE wildcards as literal title characters", async () => {
    const { prisma, queries } = setup();
    await getGuestAutomationOverview(prisma, "  ");
    assert.deepEqual(queries[0].where, {});
    const literal = setup();
    await getGuestAutomationOverview(literal.prisma, "A_100%");
    assert.deepEqual(literal.queries[0].where, { title: { contains: "A\\_100\\%", mode: "insensitive" } });
  });

  it("rejects long search terms before reading any conferences", async () => {
    const { prisma, queries } = setup();
    await assert.rejects(getGuestAutomationOverview(prisma, "会".repeat(101)), BadRequestException);
    assert.equal(queries.length, 0);
  });
});
