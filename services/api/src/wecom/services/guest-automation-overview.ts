import { Prisma } from "@prisma/client";
import { PrismaService } from "../../prisma.service";
import { field } from "./guest-service-plan";

export async function getGuestAutomationOverview(prisma: PrismaService, keyword: string) {
  const search = field(keyword, "会议关键词").replace(/[\\%_]/g, "\\$&");
  const where: Prisma.ConferenceWhereInput = search ? { title: { contains: search, mode: "insensitive" } } : {};
  const [rows, total] = await prisma.$transaction([
    prisma.conference.findMany({
      where,
      orderBy: [{ startsAt: "desc" }, { id: "desc" }],
      take: 20,
      select: {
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
      }
    }),
    prisma.conference.count({ where })
  ]);
  return {
    items: rows.map(({ id, title, _count }) => ({
      id,
      title,
      groups: _count.wecomCustomerGroups,
      plans: _count.customerGroupTasks
    })),
    total
  };
}
