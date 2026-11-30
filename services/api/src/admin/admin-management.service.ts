import { BadRequestException, ConflictException, Injectable, NotFoundException, Optional } from "@nestjs/common";
import { randomBytes } from "node:crypto";
import {
  normalizeConferenceDetailContact,
  parseGroupTicketPricing,
  validateConferenceDetailContact,
  type GroupTicketPricing
} from "@conference/shared";
import {
  AuditAction,
  CheckInStatus,
  ConferenceStatus,
  CouponScope,
  CouponType,
  DiscountType,
  FormFieldType,
  OrderStatus,
  PaymentProvider,
  PaymentStatus,
  Prisma,
  RegistrationSource,
  RegistrationSkuStatus,
  RegistrationStatus
} from "@prisma/client";
import { PrismaService } from "../prisma.service";
import { closePendingRegistrationOrder } from "../order-lifecycle/order-reservations";
import { CurrentAdmin } from "./current-admin";
import { AdminNotificationsService, formatWechatTemplateDateTime } from "./admin-notifications.service";
import { detectPaymentExceptions } from "./admin-payment-exceptions.service";
import { type CheckinMethod, formatCheckinConfig } from "../checkin/checkin.service";
import { createCheckinCredentialPayload } from "../checkin/checkin-credential";
import { orderTicketItems, resolveAdminOrderWhere } from "./admin-order-query";

export interface ApiResponse<TData> {
  code: "OK";
  message: "ok";
  data: TData;
}

const DEFAULT_PAGE = 1;
const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 100;

@Injectable()
export class AdminManagementService {
  async paymentMerchantOptions() {
    const items = await this.prisma.paymentMerchant.findMany({ orderBy: { companyName: "asc" }, select: { id: true, companyName: true } });
    return ok({ items: [{ id: "DEFAULT", companyName: "北京壹昂智创科技有限公司" }, ...items] });
  }
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly notificationsService?: AdminNotificationsService
  ) {}

  async listConferences(query: Record<string, unknown>): Promise<ApiResponse<unknown>> {
    const pagination = parsePagination(query);
    const status = readOptionalEnum(query, "status", ConferenceStatus);
    const keyword = readOptionalString(query, "keyword");
    const where: Prisma.ConferenceWhereInput = {
      ...(status ? { status } : {}),
      ...(keyword
        ? {
            OR: [
              { title: { contains: keyword, mode: "insensitive" } },
              { summary: { contains: keyword, mode: "insensitive" } },
              { location: { contains: keyword, mode: "insensitive" } }
            ]
          }
        : {})
    };

    const [items, total] = await this.prisma.$transaction([
      this.prisma.conference.findMany({
        where,
        orderBy: [{ sortOrder: "asc" }, { createdAt: "desc" }],
        skip: pagination.skip,
        take: pagination.pageSize,
        select: conferenceListSelect
      }),
      this.prisma.conference.count({ where })
    ]);

    return ok({
      items: items.map(formatConferenceListItem),
      total,
      page: pagination.page,
      pageSize: pagination.pageSize
    });
  }

  async createConference(input: unknown, admin: CurrentAdmin): Promise<ApiResponse<unknown>> {
    const request = parseConferenceInput(input, false);
    const title = ensureDefined(request.title, "title");
    const startAt = ensureDefined(request.startAt, "startAt");
    const endAt = ensureDefined(request.endAt, "endAt");
    validateConferenceDateInput(request);
    const conference = await this.prisma.conference.create({
      data: {
        title,
        slug: request.slug ?? await this.generateConferenceSlug(title),
        summary: request.subtitle,
        coverImageUrl: request.coverImage,
        startsAt: startAt,
        endsAt: endAt,
        registrationStartsAt: request.registrationStartsAt,
        registrationEndsAt: request.registrationEndsAt,
        location: request.location,
        groupRegistrationEnabled: request.groupRegistrationEnabled ?? true,
        maxTicketsPerOrder: request.maxTicketsPerOrder,
        showRegistrationCount: request.showRegistrationCount ?? false,
        showRemainingSeats: request.showRemainingSeats ?? false,
        status: request.status ?? ConferenceStatus.DRAFT,
        sortOrder: request.sortOrder ?? 0,
        page: {
          create: {
            contentJson: request.contentJson ?? {},
            styleJson: request.styleJson
          }
        },
        formDefinition: {
          create: {
            title: "报名信息",
            description: null
          }
        }
      },
      select: conferenceDetailSelect
    });

    await this.writeAudit(admin, AuditAction.CREATE, "Conference", conference.id, "Create conference", {
      title: conference.title
    });

    return ok(formatConferenceDetail(conference));
  }

  async getConference(id: string): Promise<ApiResponse<unknown>> {
    const conference = await this.prisma.conference.findUnique({
      where: { id },
      select: conferenceDetailSelect
    });

    if (!conference) {
      throw new NotFoundException("Conference not found");
    }

    return ok(formatConferenceDetail(conference));
  }

  async updateConference(id: string, input: unknown, admin: CurrentAdmin): Promise<ApiResponse<unknown>> {
    const existing = await this.ensureConference(id);
    const request = parseConferenceInput(input, true);
    validateConferenceDateInput(request, existing);
    const conference = await this.prisma.conference.update({
      where: { id },
      data: {
        ...(typeof request.title !== "undefined" ? { title: request.title } : {}),
        ...(typeof request.subtitle !== "undefined" ? { summary: request.subtitle } : {}),
        ...(typeof request.coverImage !== "undefined" ? { coverImageUrl: request.coverImage } : {}),
        ...(typeof request.startAt !== "undefined" ? { startsAt: request.startAt } : {}),
        ...(typeof request.endAt !== "undefined" ? { endsAt: request.endAt } : {}),
        ...(typeof request.registrationStartsAt !== "undefined" ? { registrationStartsAt: request.registrationStartsAt } : {}),
        ...(typeof request.registrationEndsAt !== "undefined" ? { registrationEndsAt: request.registrationEndsAt } : {}),
        ...(typeof request.location !== "undefined" ? { location: request.location } : {}),
        ...(typeof request.groupRegistrationEnabled !== "undefined"
          ? { groupRegistrationEnabled: request.groupRegistrationEnabled }
          : {}),
        ...(typeof request.maxTicketsPerOrder !== "undefined" ? { maxTicketsPerOrder: request.maxTicketsPerOrder } : {}),
        ...(typeof request.showRegistrationCount !== "undefined"
          ? { showRegistrationCount: request.showRegistrationCount }
          : {}),
        ...(typeof request.showRemainingSeats !== "undefined"
          ? { showRemainingSeats: request.showRemainingSeats }
          : {}),
        ...(typeof request.status !== "undefined" ? { status: request.status } : {}),
        ...(typeof request.sortOrder !== "undefined" ? { sortOrder: request.sortOrder } : {}),
        ...(typeof request.contentJson !== "undefined" || typeof request.styleJson !== "undefined"
          ? {
              page: {
                upsert: {
                  create: {
                    contentJson: request.contentJson ?? {},
                    styleJson: request.styleJson
                  },
                  update: {
                    ...(typeof request.contentJson !== "undefined" ? { contentJson: request.contentJson } : {}),
                    ...(typeof request.styleJson !== "undefined" ? { styleJson: request.styleJson } : {})
                  }
                }
              }
            }
          : {})
      },
      select: conferenceDetailSelect
    });

    await this.writeAudit(admin, AuditAction.UPDATE, "Conference", conference.id, "Update conference", {
      title: conference.title
    });

    return ok(formatConferenceDetail(conference));
  }

  async deleteConference(id: string, admin: CurrentAdmin): Promise<ApiResponse<unknown>> {
    const conference = await this.prisma.conference.findUnique({
      where: { id },
      select: {
        id: true,
        title: true,
        _count: { select: { orders: true, registrations: true } }
      }
    });
    if (!conference) throw new NotFoundException("Conference not found");
    if (conference._count.orders > 0 || conference._count.registrations > 0) {
      throw new ConflictException("该会议已有订单或报名记录，不能删除；请保留真实业务数据，或先清理可删除的测试报名");
    }

    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      await tx.coupon.updateMany({
        where: { conferenceId: id, deletedAt: null },
        data: { enabled: false, deletedAt: now }
      });
      await tx.promotionRule.updateMany({
        where: { conferenceId: id },
        data: { enabled: false }
      });
      await tx.conference.delete({ where: { id } });
      await tx.auditLog.create({
        data: {
          adminUserId: admin.id,
          action: AuditAction.DELETE,
          entityType: "Conference",
          entityId: id,
          summary: "Delete empty conference",
          metadataJson: { title: conference.title }
        }
      });
    });
    return ok({ id, deleted: true });
  }

  async updateConferenceStatus(id: string, input: unknown, admin: CurrentAdmin): Promise<ApiResponse<unknown>> {
    const status = readRequiredEnum(readObject(input), "status", ConferenceStatus);
    if (status === ConferenceStatus.PUBLISHED) {
      const activeSkuCount = await this.prisma.registrationSku.count({
        where: {
          conferenceId: id,
          status: RegistrationSkuStatus.ACTIVE
        }
      });

      if (activeSkuCount === 0) {
        throw new ConflictException("At least one active SKU is required before publishing");
      }
    }

    const conference = await this.prisma.conference.update({
      where: { id },
      data: { status },
      select: conferenceDetailSelect
    });

    await this.writeAudit(admin, AuditAction.UPDATE, "Conference", conference.id, "Update conference status", {
      status
    });

    return ok(formatConferenceDetail(conference));
  }

  async updateConferenceCheckInConfig(id: string, input: unknown, admin: CurrentAdmin): Promise<ApiResponse<unknown>> {
    const body = readObject(input);
    const existing = await this.prisma.conference.findUnique({
      where: { id },
      include: {
        formDefinition: {
          include: {
            fields: { where: { enabled: true }, orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] }
          }
        }
      }
    });
    if (!existing) throw new NotFoundException("Conference not found");

    const request = parseCheckInConfigInput(body, existing);

    const conference = await this.prisma.conference.update({
      where: { id },
      data: {
        checkInEnabled: request.checkInEnabled,
        checkInStartsAt: request.checkInStartsAt,
        checkInEndsAt: request.checkInEndsAt,
        checkInMethods: request.checkInMethods,
        checkInFieldBindings: request.checkInFieldBindings
      },
      select: conferenceDetailSelect
    });

    await this.writeAudit(admin, AuditAction.UPDATE, "Conference", conference.id, "Update check-in config", {
      checkInEnabled: conference.checkInEnabled,
      checkInStartsAt: conference.checkInStartsAt,
      checkInEndsAt: conference.checkInEndsAt,
      checkInMethods: conference.checkInMethods,
      checkInFieldBindings: conference.checkInFieldBindings
    });

    return ok(formatConferenceDetail(conference));
  }

  async getConferenceCheckInConfig(id: string): Promise<ApiResponse<unknown>> {
    const conference = await this.prisma.conference.findUnique({
      where: { id },
      include: {
        formDefinition: {
          include: {
            fields: { where: { enabled: true }, orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] }
          }
        }
      }
    });
    if (!conference) throw new NotFoundException("Conference not found");
    return ok(formatCheckinConfig(conference));
  }

  async listSkus(conferenceId: string): Promise<ApiResponse<unknown>> {
    await this.ensureConference(conferenceId);
    const items = await this.prisma.registrationSku.findMany({
      where: { conferenceId },
      orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
      select: skuSelect
    });

    return ok({ items });
  }

  async createSku(conferenceId: string, input: unknown, admin: CurrentAdmin): Promise<ApiResponse<unknown>> {
    await this.ensureConference(conferenceId);
    const request = parseSkuInput(input, false);
    const name = ensureDefined(request.name, "name");
    const priceCent = ensureDefined(request.priceCent, "priceCent");
    const stock = ensureDefined(request.stock, "stock");
    const groupPricing = readGroupPricing(readObject(input).groupPricingJson, priceCent);
    if (groupPricing) await this.ensureGroupConference(conferenceId, groupPricing);
    const sku = await this.prisma.registrationSku.create({
      data: {
        conferenceId,
        name,
        description: request.description,
        priceCent,
        groupPricingJson: groupPricing ? groupPricing as unknown as Prisma.InputJsonValue : Prisma.DbNull,
        stock,
        status: request.status ?? RegistrationSkuStatus.ACTIVE,
        saleStartAt: request.saleStartAt,
        saleEndAt: request.saleEndAt,
        sortOrder: request.sortOrder ?? 0
      },
      select: skuSelect
    });

    await this.writeAudit(admin, AuditAction.CREATE, "RegistrationSku", sku.id, "Create registration SKU", {
      conferenceId,
      priceCent: sku.priceCent
    });

    return ok(sku);
  }

  async updateSku(id: string, input: unknown, admin: CurrentAdmin): Promise<ApiResponse<unknown>> {
    const existing = await this.prisma.registrationSku.findUnique({
      where: { id },
      select: { id: true, conferenceId: true, priceCent: true, groupPricingJson: true, soldCount: true, lockedStock: true }
    });
    if (!existing) {
      throw new NotFoundException("Registration SKU not found");
    }

    const request = parseSkuInput(input, true, existing.soldCount + existing.lockedStock);
    const body = readObject(input);
    const groupPricing = readGroupPricing(Object.hasOwn(body, "groupPricingJson") ? body.groupPricingJson : existing.groupPricingJson, request.priceCent ?? existing.priceCent);
    if (groupPricing) await this.ensureGroupConference(existing.conferenceId, groupPricing);
    const changesPricing = request.priceCent !== undefined || Object.hasOwn(body, "groupPricingJson");
    const sku = await this.prisma.registrationSku.update({
      where: {
        id,
        ...(changesPricing ? { priceCent: existing.priceCent, groupPricingJson: { equals: existing.groupPricingJson ?? Prisma.DbNull } } : {}),
        ...(request.stock !== undefined ? { soldCount: existing.soldCount, lockedStock: existing.lockedStock } : {})
      },
      data: {
        ...(typeof request.name !== "undefined" ? { name: request.name } : {}),
        ...(typeof request.description !== "undefined" ? { description: request.description } : {}),
        ...(typeof request.priceCent !== "undefined" ? { priceCent: request.priceCent } : {}),
        ...(Object.hasOwn(body, "groupPricingJson") ? { groupPricingJson: groupPricing ? groupPricing as unknown as Prisma.InputJsonValue : Prisma.DbNull } : {}),
        ...(typeof request.stock !== "undefined" ? { stock: request.stock } : {}),
        ...(typeof request.status !== "undefined" ? { status: request.status } : {}),
        ...(typeof request.saleStartAt !== "undefined" ? { saleStartAt: request.saleStartAt } : {}),
        ...(typeof request.saleEndAt !== "undefined" ? { saleEndAt: request.saleEndAt } : {}),
        ...(typeof request.sortOrder !== "undefined" ? { sortOrder: request.sortOrder } : {})
      },
      select: skuSelect
    }).catch((error: unknown) => {
      if (error && typeof error === "object" && "code" in error && error.code === "P2025") {
        throw new ConflictException("票种价格、团体规则或库存已被更新，请刷新后重新保存");
      }
      throw error;
    });

    await this.writeAudit(admin, AuditAction.UPDATE, "RegistrationSku", sku.id, "Update registration SKU", {
      priceCent: sku.priceCent
    });

    return ok(sku);
  }

  private async ensureGroupConference(conferenceId: string, rules: GroupTicketPricing) {
    const conference = await this.prisma.conference.findUnique({
      where: { id: conferenceId }, select: { groupRegistrationEnabled: true, maxTicketsPerOrder: true }
    });
    if (!conference) throw new NotFoundException("Conference not found");
    if (!conference.groupRegistrationEnabled) throw new BadRequestException("请先在会议基础配置中启用团体报名");
    const requiredCapacity = rules.mode === "PACKAGE" ? rules.packages!.at(-1)!.quantity : rules.minQuantity;
    if (conference.maxTicketsPerOrder !== null && conference.maxTicketsPerOrder < requiredCapacity) {
      throw new BadRequestException("团体票最低人数不能超过会议单笔最大票数，请先调整会议配置");
    }
  }

  async listFormFields(conferenceId: string): Promise<ApiResponse<unknown>> {
    const form = await this.ensureFormDefinition(conferenceId);
    const items = await this.prisma.formField.findMany({
      where: { formDefinitionId: form.id },
      orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
      select: formFieldSelect
    });

    return ok({ formId: form.id, items });
  }

  async createFormField(conferenceId: string, input: unknown, admin: CurrentAdmin): Promise<ApiResponse<unknown>> {
    const form = await this.ensureFormDefinition(conferenceId);
    const request = parseFormFieldInput(input, false);
    const label = ensureDefined(request.label, "label");
    const fieldKey = ensureDefined(request.fieldKey, "fieldKey");
    const type = ensureDefined(request.type, "type");
    const field = await catchUniqueConstraint(
      this.prisma.formField.create({
        data: {
          formDefinitionId: form.id,
          label,
          fieldKey,
          type,
          required: request.required ?? false,
          placeholder: request.placeholder,
          optionsJson: request.optionsJson,
          validationJson: request.validationJson,
          sortOrder: request.sortOrder ?? 0,
          enabled: request.enabled ?? true
        },
        select: formFieldSelect
      }),
      "fieldKey already exists in this form"
    );

    await this.writeAudit(admin, AuditAction.CREATE, "FormField", field.id, "Create form field", {
      conferenceId,
      fieldKey: field.fieldKey
    });

    return ok(field);
  }

  async importFormFields(conferenceId: string, input: unknown, admin: CurrentAdmin): Promise<ApiResponse<unknown>> {
    const body = readObject(input);
    const sourceConferenceId = readRequiredString(body, "sourceConferenceId");
    if (sourceConferenceId === conferenceId) {
      throw new BadRequestException("请选择其他会议的报名字段");
    }
    if (!Array.isArray(body.fieldIds) || body.fieldIds.length === 0 || body.fieldIds.length > 200
      || body.fieldIds.some(id => typeof id !== "string" || !id.trim())) {
      throw new BadRequestException("请选择 1 至 200 个报名字段");
    }
    const fieldIds = (body.fieldIds as string[]).map(id => id.trim());
    if (new Set(fieldIds).size !== fieldIds.length) {
      throw new BadRequestException("报名字段不能重复选择");
    }

    try {
      return ok(await this.prisma.$transaction(async tx => {
        const target = await tx.conference.findUnique({ where: { id: conferenceId }, select: { id: true } });
        const source = await tx.conference.findUnique({ where: { id: sourceConferenceId }, select: { id: true } });
        if (!target || !source) throw new NotFoundException("来源会议或当前会议不存在");
        const sourceForm = await tx.formDefinition.findUnique({ where: { conferenceId: sourceConferenceId }, select: { id: true } });
        if (!sourceForm) throw new BadRequestException("来源会议尚未配置报名字段");
        const sourceFields = await tx.formField.findMany({
          where: { formDefinitionId: sourceForm.id, id: { in: fieldIds } },
          orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }, { id: "asc" }],
          select: formFieldSelect
        });
        if (sourceFields.length !== fieldIds.length) {
          throw new BadRequestException("部分字段不属于来源会议或已被移除，请重新选择");
        }
        const form = await tx.formDefinition.upsert({
          where: { conferenceId }, update: {},
          create: { conferenceId, title: "报名信息", description: null }, select: { id: true }
        });
        const existing = await tx.formField.findMany({ where: { formDefinitionId: form.id }, select: { fieldKey: true, sortOrder: true } });
        const keys = new Set(existing.map(field => field.fieldKey));
        const copied = sourceFields.filter(field => !keys.has(field.fieldKey));
        const skippedFieldKeys = sourceFields.filter(field => keys.has(field.fieldKey)).map(field => field.fieldKey);
        const lastSortOrder = Math.max(-1, ...existing.map(field => field.sortOrder));
        if (lastSortOrder + copied.length > 2147483647) throw new BadRequestException("字段排序值过大，请先调整当前会议的字段排序");

        if (copied.length) {
          // Copy configuration only. Existing definitions and submitted registration snapshots stay untouched.
          await tx.formField.createMany({ data: copied.map((field, index) => ({
            formDefinitionId: form.id,
            label: field.label, fieldKey: field.fieldKey, type: field.type,
            required: field.required, enabled: field.enabled, placeholder: field.placeholder,
            optionsJson: field.optionsJson === null ? Prisma.DbNull : field.optionsJson as Prisma.InputJsonValue,
            validationJson: field.validationJson === null ? Prisma.DbNull : field.validationJson as Prisma.InputJsonValue,
            sortOrder: lastSortOrder + index + 1
          })) });
          await tx.auditLog.create({ data: {
            adminUserId: admin.id, action: AuditAction.CREATE, entityType: "FormDefinition", entityId: form.id,
            summary: "Import registration fields from another conference",
            metadataJson: { conferenceId, sourceConferenceId, sourceFieldIds: copied.map(field => field.id), copiedFieldKeys: copied.map(field => field.fieldKey), skippedFieldKeys }
          } });
        }
        const items = await tx.formField.findMany({
          where: { formDefinitionId: form.id },
          orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }, { id: "asc" }], select: formFieldSelect
        });
        return { formId: form.id, items, copiedCount: copied.length, skippedFieldKeys };
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }));
    } catch (error) {
      if (isRecord(error) && ["P2002", "P2034"].includes(String(error.code))) {
        throw new ConflictException("报名字段配置已发生变化，请刷新后重试；已有字段不会被覆盖");
      }
      throw error;
    }
  }

  async updateFormField(id: string, input: unknown, admin: CurrentAdmin): Promise<ApiResponse<unknown>> {
    const existing = await this.prisma.formField.findUnique({
      where: { id },
      select: { id: true, type: true, optionsJson: true }
    });
    if (!existing) {
      throw new NotFoundException("Form field not found");
    }

    const request = parseFormFieldInput(input, true, existing);
    const field = await catchUniqueConstraint(
      this.prisma.formField.update({
        where: { id },
        data: {
          ...(typeof request.label !== "undefined" ? { label: request.label } : {}),
          ...(typeof request.fieldKey !== "undefined" ? { fieldKey: request.fieldKey } : {}),
          ...(typeof request.type !== "undefined" ? { type: request.type } : {}),
          ...(typeof request.required !== "undefined" ? { required: request.required } : {}),
          ...(typeof request.placeholder !== "undefined" ? { placeholder: request.placeholder } : {}),
          ...(typeof request.optionsJson !== "undefined" ? { optionsJson: request.optionsJson } : {}),
          ...(typeof request.validationJson !== "undefined" ? { validationJson: request.validationJson } : {}),
          ...(typeof request.sortOrder !== "undefined" ? { sortOrder: request.sortOrder } : {}),
          ...(typeof request.enabled !== "undefined" ? { enabled: request.enabled } : {})
        },
        select: formFieldSelect
      }),
      "fieldKey already exists in this form"
    );

    await this.writeAudit(admin, AuditAction.UPDATE, "FormField", field.id, "Update form field", {
      fieldKey: field.fieldKey
    });

    return ok(field);
  }

  async disableFormField(id: string, admin: CurrentAdmin): Promise<ApiResponse<unknown>> {
    const field = await this.prisma.formField.update({
      where: { id },
      data: { enabled: false },
      select: formFieldSelect
    });

    await this.writeAudit(admin, AuditAction.DELETE, "FormField", field.id, "Disable form field", {
      fieldKey: field.fieldKey
    });

    return ok(field);
  }

  async listOrders(query: Record<string, unknown>): Promise<ApiResponse<unknown>> {
    const pagination = parsePagination(query);
    const result = await this.prisma.$transaction(async (tx) => {
      const where = await resolveAdminOrderWhere(tx, query);
      const [items, total, amounts, paid, refunds] = await Promise.all([
        tx.order.findMany({
          where,
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          skip: pagination.skip,
          take: pagination.pageSize,
          select: orderListSelect
        }),
        tx.order.count({ where }),
        tx.order.aggregate({ where, _sum: { payableAmountCent: true, discountAmountCent: true } }),
        tx.order.aggregate({ where: { AND: [where, { status: { in: [OrderStatus.PAID, OrderStatus.REFUNDED] } }] },
          _count: { _all: true }, _sum: { paidAmountCent: true } }),
        tx.refund.aggregate({ where: { order: where, status: "SUCCESS" }, _sum: { amountCent: true } })
      ]);
      const paidAmountCent = paid._sum.paidAmountCent ?? 0;
      const refundedAmountCent = refunds._sum.amountCent ?? 0;
      return {
        items: items.map(formatOrderListItem),
        total,
        page: pagination.page,
        pageSize: pagination.pageSize,
        summary: { orderCount: total, paidOrderCount: paid._count._all, paidAmountCent, refundedAmountCent,
          netPaidAmountCent: paidAmountCent - refundedAmountCent,
          payableAmountCent: amounts._sum.payableAmountCent ?? 0, discountAmountCent: amounts._sum.discountAmountCent ?? 0 }
      };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
    return ok(result);
  }

  async orderSkuOptions(query: Record<string, unknown>) {
    const conferenceId = readOptionalString(query, "conferenceId");
    return ok({ items: await this.prisma.registrationSku.findMany({
      where: conferenceId ? { conferenceId } : {}, orderBy: [{ conferenceId: "asc" }, { sortOrder: "asc" }, { id: "asc" }],
      select: { id: true, name: true, conferenceId: true, conference: { select: { title: true } } }
    }) });
  }

  async recycleOrders(input: unknown, admin: CurrentAdmin) {
    const body = readObject(input);
    const reason = readRequiredString(body, "reason");
    if (reason.length > 300) throw new BadRequestException("删除原因不能超过 300 字");
    if (!Array.isArray(body.orderNos) || !body.orderNos.length || body.orderNos.length > 100
      || body.orderNos.some(value => typeof value !== "string" || !value.trim())) {
      throw new BadRequestException("请选择 1 至 100 个订单");
    }
    const orderNos = [...new Set(body.orderNos as string[])];
    return ok(await this.prisma.$transaction(async tx => {
      const orders = await tx.order.findMany({ where: { orderNo: { in: orderNos } }, select: {
        id: true, orderNo: true, status: true, adminDeletedAt: true,
        refunds: { where: { status: { in: ["REQUESTED", "APPROVED", "PROCESSING"] } }, select: { id: true } }
      } });
      if (orders.length !== orderNos.length) throw new NotFoundException("部分订单不存在，请刷新后重试");
      if (orders.some(order => order.status === OrderStatus.PENDING)) throw new ConflictException("待支付订单请先关闭或等待支付完成，再移入回收站");
      if (orders.some(order => order.refunds.length)) throw new ConflictException("存在退款申请或处理中退款，请先处理退款");
      const ids = orders.filter(order => !order.adminDeletedAt).map(order => order.id);
      const deleted = await tx.order.updateMany({ where: { id: { in: ids }, adminDeletedAt: null },
        data: { adminDeletedAt: new Date(), adminDeletedBy: admin.id, adminDeleteReason: reason } });
      if (deleted.count !== ids.length) throw new ConflictException("订单已发生变化，请刷新后重试");
      if (deleted.count) await tx.auditLog.create({ data: {
        adminUserId: admin.id, action: AuditAction.DELETE, entityType: "OrderRecycleBin", entityId: null,
        summary: "Move orders to admin recycle bin; financial and attendance records retained",
        metadataJson: { orderNos, reason, count: deleted.count }
      } });
      return { deleted: deleted.count, alreadyDeleted: orders.length - ids.length };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }));
  }

  async restoreOrder(orderNo: string, admin: CurrentAdmin) {
    return ok(await this.prisma.$transaction(async tx => {
      const order = await tx.order.findUnique({ where: { orderNo }, select: { id: true, adminDeletedAt: true } });
      if (!order) throw new NotFoundException("订单不存在");
      if (!order.adminDeletedAt) return { restored: 0 };
      await tx.order.update({ where: { id: order.id }, data: { adminDeletedAt: null, adminDeletedBy: null, adminDeleteReason: null } });
      await tx.auditLog.create({ data: { adminUserId: admin.id, action: AuditAction.UPDATE,
        entityType: "OrderRecycleBin", entityId: order.id, summary: "Restore order from admin recycle bin", metadataJson: { orderNo } } });
      return { restored: 1 };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }));
  }
  async getOrder(orderNo: string): Promise<ApiResponse<unknown>> {
    const order = await this.prisma.order.findUnique({
      where: { orderNo },
      select: orderDetailSelect
    });

    if (!order) {
      throw new NotFoundException("Order not found");
    }

    const exceptionReviewLogs = await this.prisma.auditLog.findMany({
      where: {
        entityType: "PaymentException",
        entityId: order.id
      },
      orderBy: [{ createdAt: "desc" }],
      take: 10,
      select: {
        id: true,
        summary: true,
        metadataJson: true,
        createdAt: true,
        adminUser: {
          select: {
            username: true,
            displayName: true
          }
        }
      }
    });

    return ok(formatOrderDetail(order, exceptionReviewLogs));
  }

  async closeOrder(orderNo: string, admin: CurrentAdmin): Promise<ApiResponse<unknown>> {
    const order = await this.prisma.order.findUnique({
      where: { orderNo },
      select: orderDeleteSelect
    });
    if (!order) {
      throw new NotFoundException("Order not found");
    }
    const blockReason = orderDeleteBlockReason(order);
    if (blockReason) {
      throw new ConflictException(blockReason);
    }

    const closed = await this.prisma.$transaction((tx) =>
      closePendingRegistrationOrder(tx, order, new Date(), "后台关闭待支付订单")
    );
    if (!closed) throw new ConflictException("订单状态刚刚发生变化，请刷新后重试");
    await this.writeAudit(admin, AuditAction.UPDATE, "Order", order.id, "Close pending order", {
      orderNo: order.orderNo
    });
    return ok({ orderNo: order.orderNo, closed: 1, skipped: 0, failed: 0 });
  }

  async deleteOrder(orderNo: string, input: unknown, admin: CurrentAdmin): Promise<ApiResponse<unknown>> {
    return this.recycleOrders({ ...readObject(input), orderNos: [orderNo] }, admin);
  }

  async previewConferenceTestDataCleanup(conferenceId: string): Promise<ApiResponse<unknown>> {
    return ok(await this.readConferenceTestDataPlan(this.prisma, conferenceId));
  }

  async cleanupConferenceTestData(
    conferenceId: string,
    input: unknown,
    admin: CurrentAdmin
  ): Promise<ApiResponse<unknown>> {
    const body = readObject(input);
    const confirmation = readRequiredString(body, "confirmation");

    const result = await this.prisma.$transaction(async (tx) => {
      const plan = await this.readConferenceTestDataPlan(tx, conferenceId);
      if (confirmation !== plan.conferenceTitle) {
        throw new BadRequestException("请输入完整会议名称确认清理");
      }

      const registrationIds = plan.mockRegistrations.items.map((item) => item.id);
      const registeredOrderIds = plan.mockRegistrations.items.map((item) => item.orderId);
      const standaloneOrderIds = plan.standaloneMockOrders.items.map((item) => item.id);
      const orderIds = [...registeredOrderIds, ...standaloneOrderIds];
      const skuCounts = new Map<string, number>();
      for (const item of plan.mockRegistrations.items) {
        for (const attendee of item.attendees) {
          skuCounts.set(attendee.skuId, (skuCounts.get(attendee.skuId) ?? 0) + 1);
        }
      }

      if (registrationIds.length > 0) {
        const deleted = await tx.registration.deleteMany({ where: { id: { in: registrationIds } } });
        if (deleted.count !== registrationIds.length) {
          throw new ConflictException("测试报名数据已发生变化，请重新预览后再清理");
        }
        for (const [skuId, count] of skuCounts) {
          const stockResult = await tx.registrationSku.updateMany({
            where: { id: skuId, soldCount: { gte: count } },
            data: { soldCount: { decrement: count } }
          });
          if (stockResult.count !== 1) {
            throw new ConflictException("票种库存计数异常，测试数据未清理，请先核对库存");
          }
        }
      }

      if (orderIds.length > 0) {
        await tx.refund.deleteMany({
          where: {
            orderId: { in: orderIds },
            OR: [{ provider: null }, { provider: { not: PaymentProvider.WECHAT } }]
          }
        });
        await tx.invoiceApplication.deleteMany({ where: { orderId: { in: orderIds } } });
        const deleted = await tx.order.deleteMany({
          where: {
            id: { in: orderIds },
            payments: { none: { provider: PaymentProvider.WECHAT } },
            refunds: { none: { provider: PaymentProvider.WECHAT } }
          }
        });
        if (deleted.count !== orderIds.length) {
          throw new ConflictException("订单支付状态已发生变化，请重新预览后再清理");
        }
      }

      await tx.auditLog.create({
        data: {
          adminUserId: admin.id,
          action: AuditAction.DELETE,
          entityType: "ConferenceTestData",
          entityId: conferenceId,
          summary: "Delete conference mock test data",
          metadataJson: {
            conferenceTitle: plan.conferenceTitle,
            mockRegistrationCount: registrationIds.length,
            standaloneMockOrderCount: standaloneOrderIds.length,
            protectedRecordCount: plan.protectedRecords.count,
            orderNos: [...plan.mockRegistrations.items, ...plan.standaloneMockOrders.items]
              .slice(0, 50)
              .map((item) => item.orderNo)
          }
        }
      });

      return {
        conferenceId,
        conferenceTitle: plan.conferenceTitle,
        deletedRegistrations: registrationIds.length,
        deletedOrders: orderIds.length,
        protectedRecords: plan.protectedRecords.count
      };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });

    return ok(result);
  }

  async closeOrdersByFilter(input: unknown, admin: CurrentAdmin): Promise<ApiResponse<unknown>> {
    const body = readObject(input);
    const where = await resolveAdminOrderWhere(this.prisma, { ...body, deleted: false });
    const onlyExceptions = readOptionalBoolean(body, "onlyExceptions");
    const orders = await this.prisma.order.findMany({
      where,
      orderBy: [{ createdAt: "desc" }],
      take: 1000,
      select: orderDeleteSelect
    });
    const candidates = onlyExceptions ? orders.filter((order) => detectPaymentExceptions(order).length > 0) : orders;
    const closeable = candidates.filter((order) => !orderDeleteBlockReason(order));
    let closedCount = 0;
    for (const order of closeable) {
      const closed = await this.prisma.$transaction((tx) =>
        closePendingRegistrationOrder(tx, order, new Date(), "后台批量关闭待支付订单")
      );
      if (closed) closedCount += 1;
    }
    await this.writeAudit(admin, AuditAction.UPDATE, "Order", null, "Bulk close pending orders by filter", {
      filters: sanitizeDeleteFilters(body),
      matchedCount: candidates.length,
      closedCount,
      skippedCount: candidates.length - closedCount
    });
    return ok({
      closed: closedCount,
      skipped: candidates.length - closedCount,
      failed: 0,
      matched: candidates.length
    });
  }

  async deleteOrdersByFilter(input: unknown, admin: CurrentAdmin): Promise<ApiResponse<unknown>> {
    return this.closeOrdersByFilter(input, admin);
  }

  async listRegistrations(query: Record<string, unknown>): Promise<ApiResponse<unknown>> {
    const pagination = parsePagination(query);
    const where = parseRegistrationWhere(query);
    const [items, total] = await this.prisma.$transaction([
      this.prisma.registration.findMany({
        where,
        orderBy: [{ createdAt: "desc" }],
        skip: pagination.skip,
        take: pagination.pageSize,
        select: registrationListSelect
      }),
      this.prisma.registration.count({ where })
    ]);

    return ok({
      items: items.map(formatRegistrationListItem),
      total,
      page: pagination.page,
      pageSize: pagination.pageSize
    });
  }

  private async readConferenceTestDataPlan(
    client: Pick<Prisma.TransactionClient, "conference" | "registration" | "order">,
    conferenceId: string
  ) {
    const conference = await client.conference.findUnique({
      where: { id: conferenceId },
      select: { id: true, title: true }
    });
    if (!conference) throw new NotFoundException("Conference not found");

    const [registrations, orders] = await Promise.all([
      client.registration.findMany({
        where: { conferenceId },
        orderBy: [{ createdAt: "desc" }],
        select: testDataRegistrationSelect
      }),
      client.order.findMany({
        where: { conferenceId },
        orderBy: [{ createdAt: "desc" }],
        select: testDataOrderSelect
      })
    ]);
    const mockRegistrations = registrations.filter(isMockRegistrationCleanupCandidate);
    const standaloneOrders = orders.filter((item) => !item.registration);
    const standaloneMockOrders = standaloneOrders.filter(isStandaloneMockOrderCleanupCandidate);
    const protectedOrderNos = new Set([
      ...registrations.filter((item) => !isMockRegistrationCleanupCandidate(item)).map((item) => item.order.orderNo),
      ...standaloneOrders.filter((item) => !isStandaloneMockOrderCleanupCandidate(item)).map((item) => item.orderNo)
    ]);

    return {
      conferenceId: conference.id,
      conferenceTitle: conference.title,
      mockRegistrations: {
        count: mockRegistrations.length,
        items: mockRegistrations.map((item) => ({
          id: item.id,
          registrationNo: item.registrationNo,
          attendeeName: item.attendeeName,
          orderId: item.orderId,
          orderNo: item.order.orderNo,
          attendees: item.attendees
        }))
      },
      standaloneMockOrders: {
        count: standaloneMockOrders.length,
        items: standaloneMockOrders.map((item) => ({ id: item.id, orderNo: item.orderNo }))
      },
      protectedRecords: {
        count: protectedOrderNos.size,
        orderNos: Array.from(protectedOrderNos).slice(0, 20),
        reason: "出现微信支付流水、人工免支付报名或来源不明确，系统不会自动删除"
      }
    };
  }

  async createComplimentaryRegistration(input: unknown, admin: CurrentAdmin): Promise<ApiResponse<unknown>> {
    const body = readObject(input);
    const conferenceId = readRequiredString(body, "conferenceId");
    const skuId = readRequiredString(body, "skuId");
    const attendeeName = readRequiredString(body, "attendeeName");
    const phone = readRequiredString(body, "phone");
    const company = readOptionalNullableString(body, "company") ?? null;
    const title = readOptionalNullableString(body, "title") ?? null;
    const userId = readOptionalNullableString(body, "userId") ?? null;
    const adminRemark = readOptionalNullableString(body, "adminRemark") ?? null;
    const suppliedFormData = readOptionalJsonObject(body, "formDataJson") ?? {};
    const formDataJson = {
      ...suppliedFormData,
      attendeeName,
      phone,
      ...(company ? { company } : {}),
      ...(title ? { title } : {})
    } satisfies Prisma.InputJsonObject;

    const [conference, sku, user] = await Promise.all([
      this.prisma.conference.findUnique({
        where: { id: conferenceId },
        select: { id: true, title: true, startsAt: true, location: true, checkInEnabled: true }
      }),
      this.prisma.registrationSku.findFirst({
        where: { id: skuId, conferenceId },
        select: { id: true, name: true, priceCent: true, stock: true, lockedStock: true, soldCount: true }
      }),
      userId ? this.prisma.user.findUnique({ where: { id: userId }, select: { id: true } }) : Promise.resolve(null)
    ]);
    if (!conference) throw new NotFoundException("Conference not found");
    if (!sku) throw new NotFoundException("Registration SKU not found");
    if (userId && !user) throw new NotFoundException("User not found");
    if (sku.stock - sku.lockedStock - sku.soldCount < 1) throw new ConflictException("该票种库存不足");

    const now = new Date();
    const orderNo = generateAdminOrderNo(now);
    const registrationNo = `R${orderNo}`;
    const registration = await this.prisma.$transaction(async (tx) => {
      const stockResult = await tx.registrationSku.updateMany({
        where: {
          id: sku.id,
          lockedStock: sku.lockedStock,
          soldCount: sku.soldCount,
          stock: { gte: sku.lockedStock + sku.soldCount + 1 }
        },
        data: { soldCount: { increment: 1 } }
      });
      if (stockResult.count !== 1) throw new ConflictException("该票种库存刚刚发生变化，请刷新后重试");

      const order = await tx.order.create({
        data: {
          orderNo,
          userId,
          conferenceId,
          skuId,
          originAmountCent: sku.priceCent,
          discountAmountCent: sku.priceCent,
          payableAmountCent: 0,
          paidAmountCent: 0,
          status: OrderStatus.PAID,
          attendeeName,
          phone,
          submittedFormJson: formDataJson,
          registrationSnapshotJson: {
            source: RegistrationSource.ADMIN_COMPLIMENTARY,
            conferenceId,
            skuId,
            skuName: sku.name,
            attendeeName,
            phone,
            formData: formDataJson
          },
          paidAt: now,
          items: {
            create: {
              skuId,
              skuName: sku.name,
              unitPriceCent: sku.priceCent,
              quantity: 1,
              totalAmountCent: sku.priceCent
            }
          },
          ...(sku.priceCent > 0
            ? {
                discounts: {
                  create: {
                    type: DiscountType.MEMBER_PRICE,
                    title: "主办方邀请免支付",
                    amountCent: sku.priceCent,
                    snapshotJson: { source: RegistrationSource.ADMIN_COMPLIMENTARY }
                  }
                }
              }
            : {})
        }
      });
      const created = await tx.registration.create({
        data: {
          registrationNo,
          userId,
          conferenceId,
          skuId,
          orderId: order.id,
          attendeeName,
          phone,
          formDataJson,
          paidAmountCent: 0,
          status: RegistrationStatus.CONFIRMED,
          source: RegistrationSource.ADMIN_COMPLIMENTARY,
          confirmedAt: now,
          adminRemark,
          attendees: {
            create: {
              skuId,
              name: attendeeName,
              phone,
              company,
              title,
              formDataJson,
              checkInStatus: conference.checkInEnabled ? CheckInStatus.PENDING : CheckInStatus.NOT_REQUIRED,
              adminRemark
            }
          }
        },
        select: registrationDetailSelect
      });
      await tx.auditLog.create({
        data: {
          adminUserId: admin.id,
          action: AuditAction.CREATE,
          entityType: "Registration",
          entityId: created.id,
          summary: "Create complimentary registration",
          metadataJson: { registrationNo, conferenceId, skuId, linkedUser: Boolean(userId) }
        }
      });
      return created;
    });
    await this.notificationsService?.dispatchBusinessNotification({
      userId,
      sourceKey: `registration-confirmed:${orderNo}`,
      type: "REGISTRATION_CONFIRMED",
      title: "主办方邀请报名已确认",
      summary: `${conference.title} · ${attendeeName}`,
      route: `/pages/registration-success/index?registrationId=${encodeURIComponent(registration.id)}`,
      payloadJson: {
        registrationId: registration.id,
        orderNo,
        conferenceTitle: conference.title,
        conferenceStartsAt: conference.startsAt.toISOString(),
        conferenceLocation: conference.location,
        attendeeName,
        paidAmountCent: 0,
        complimentary: true
      },
      templateCode: "REGISTRATION_SUCCESS",
      variables: {
        会议名称: conference.title,
        会议时间: formatWechatTemplateDateTime(conference.startsAt),
        会议地点: conference.location,
        参会人姓名: attendeeName,
        订单号: orderNo,
        报名状态: "报名成功"
      }
    });
    return ok(formatRegistrationDetail(registration));
  }

  async deleteRegistration(id: string, admin: CurrentAdmin): Promise<ApiResponse<unknown>> {
    const registration = await this.prisma.registration.findUnique({
      where: { id },
      select: {
        id: true,
        registrationNo: true,
        source: true,
        orderId: true,
        attendees: { select: { skuId: true } },
        order: { select: { payments: { select: { provider: true, status: true } } } }
      }
    });
    if (!registration) throw new NotFoundException("Registration not found");
    const successfulWechatPayment = registration.order.payments.some(
      (payment) => payment.provider === PaymentProvider.WECHAT && payment.status === PaymentStatus.SUCCESS
    );
    const mockOnly = registration.order.payments.length > 0
      && registration.order.payments.every((payment) => payment.provider === PaymentProvider.MOCK);
    if (successfulWechatPayment || (registration.source !== RegistrationSource.ADMIN_COMPLIMENTARY && !mockOnly)) {
      throw new ConflictException("真实微信支付报名必须保留用于财务审计，不能删除");
    }

    const skuCounts = new Map<string, number>();
    for (const attendee of registration.attendees) {
      skuCounts.set(attendee.skuId, (skuCounts.get(attendee.skuId) ?? 0) + 1);
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.registration.delete({ where: { id } });
      for (const [attendeeSkuId, count] of skuCounts) {
        const stockResult = await tx.registrationSku.updateMany({
          where: { id: attendeeSkuId, soldCount: { gte: count } },
          data: { soldCount: { decrement: count } }
        });
        if (stockResult.count !== 1) {
          throw new ConflictException("票种库存计数异常，报名记录未删除，请先核对库存");
        }
      }
      await tx.order.delete({ where: { id: registration.orderId } });
      await tx.auditLog.create({
        data: {
          adminUserId: admin.id,
          action: AuditAction.DELETE,
          entityType: "Registration",
          entityId: id,
          summary: "Delete eligible registration",
          metadataJson: { registrationNo: registration.registrationNo, source: registration.source }
        }
      });
    });
    return ok({ id, registrationNo: registration.registrationNo, deleted: true });
  }

  async getRegistration(id: string): Promise<ApiResponse<unknown>> {
    const registration = await this.prisma.registration.findUnique({
      where: { id },
      select: registrationDetailSelect
    });

    if (!registration) {
      throw new NotFoundException("Registration not found");
    }

    return ok(formatRegistrationDetail(registration));
  }

  async getRegistrationDetail(id: string): Promise<ApiResponse<unknown>> {
    const registration = await this.prisma.registration.findUnique({
      where: { id },
      select: registrationDetailSelect
    });

    if (!registration) {
      throw new NotFoundException("Registration not found");
    }

    const auditLogs = await this.getRegistrationAuditRows(registration);
    return ok({
      ...formatRegistrationDetail(registration),
      credential: {
        registrationNo: registration.registrationNo,
        credentialCode: registration.registrationNo,
        qrPayload: createCheckinCredentialPayload(registration.id, registration.registrationNo, registration.credentialVersion),
        checkInProgress: summarizeCheckIn(registration.attendees)
      },
      auditLogs: auditLogs.map(formatAuditTimelineItem),
      timeline: buildRegistrationTimeline(registration, auditLogs)
    });
  }

  async getRegistrationAuditLogs(id: string): Promise<ApiResponse<unknown>> {
    const registration = await this.prisma.registration.findUnique({
      where: { id },
      select: registrationDetailSelect
    });

    if (!registration) {
      throw new NotFoundException("Registration not found");
    }

    const auditLogs = await this.getRegistrationAuditRows(registration);
    return ok({ items: auditLogs.map(formatAuditTimelineItem) });
  }

  async updateRegistrationRemark(id: string, input: unknown, admin: CurrentAdmin): Promise<ApiResponse<unknown>> {
    const adminRemark = readRegistrationRemark(input);
    const registration = await this.prisma.registration.update({
      where: { id },
      data: {
        adminRemark,
        remarkUpdatedAt: new Date(),
        remarkUpdatedBy: admin.id
      },
      select: registrationDetailSelect
    });

    await this.writeAudit(admin, AuditAction.UPDATE, "Registration", registration.id, "Update registration remark", {
      registrationNo: registration.registrationNo
    });

    return ok(formatRegistrationDetail(registration));
  }

  async updateRegistrationFormValues(id: string, input: unknown, admin: CurrentAdmin): Promise<ApiResponse<unknown>> {
    const body = readObject(input);
    const nextFormData = readOptionalJsonObject(body, "formDataJson") ?? readOptionalJsonObject(body, "values");
    if (!nextFormData) {
      throw new BadRequestException("formDataJson is required");
    }
    const current = await this.prisma.registration.findUnique({
      where: { id },
      include: { attendees: { orderBy: { createdAt: "asc" }, take: 1 } }
    });
    if (!current) throw new NotFoundException("Registration not found");

    const profilePatch = deriveRegistrationProfilePatch(nextFormData, current.attendeeName, current.phone);
    const attendeePatch = deriveAttendeeProfilePatch(nextFormData, current.attendees[0]);
    const registration = await this.prisma.$transaction(async (tx) => {
      await tx.registration.update({
        where: { id },
        data: {
          formDataJson: nextFormData,
          ...profilePatch
        }
      });
      if (current.attendees[0]) {
        await tx.registrationAttendee.update({
          where: { id: current.attendees[0].id },
          data: {
            formDataJson: nextFormData,
            ...attendeePatch
          }
        });
      }
      await tx.auditLog.create({
        data: {
          adminUserId: admin.id,
          action: AuditAction.UPDATE,
          entityType: "Registration",
          entityId: id,
          summary: "Update registration form values",
          metadataJson: {
            registrationNo: current.registrationNo,
            before: current.formDataJson,
            after: nextFormData
          }
        }
      });
      return tx.registration.findUniqueOrThrow({ where: { id }, select: registrationDetailSelect });
    });

    return ok(formatRegistrationDetail(registration));
  }

  async checkInRegistrationAttendee(id: string, admin: CurrentAdmin): Promise<ApiResponse<unknown>> {
    const attendee = await this.prisma.registrationAttendee.findUnique({
      where: { id },
      select: {
        id: true,
        checkInStatus: true,
        registration: {
          select: {
            id: true,
            registrationNo: true,
            status: true,
            order: {
              select: {
                status: true
              }
            }
          }
        }
      }
    });

    if (!attendee) {
      throw new NotFoundException("Registration attendee not found");
    }

    if (attendee.registration.status !== RegistrationStatus.CONFIRMED || attendee.registration.order.status !== OrderStatus.PAID) {
      throw new ConflictException("只能核销已支付确认的参会人");
    }

    if (attendee.checkInStatus === CheckInStatus.CHECKED_IN) {
      throw new ConflictException("该参会人已核销");
    }

    if (attendee.checkInStatus !== CheckInStatus.PENDING) {
      throw new ConflictException("当前参会人不可核销");
    }

    const updated = await this.prisma.registrationAttendee.update({
      where: { id },
      data: {
        checkInStatus: CheckInStatus.CHECKED_IN,
        checkedInAt: new Date(),
        checkedInBy: admin.id
      },
      select: attendeeSelect
    });

    await this.writeAudit(admin, AuditAction.UPDATE, "RegistrationAttendee", updated.id, "Check in attendee", {
      registrationNo: attendee.registration.registrationNo
    });

    return ok(formatAttendee(updated));
  }

  async listCoupons(query: Record<string, unknown>): Promise<ApiResponse<unknown>> {
    const pagination = parsePagination(query);
    const conferenceId = readOptionalString(query, "conferenceId");
    const enabled = readOptionalBoolean(query, "enabled");
    const keyword = readOptionalString(query, "keyword");
    const where: Prisma.CouponWhereInput = {
      deletedAt: null,
      ...(conferenceId ? { conferenceId } : {}),
      ...(typeof enabled === "boolean" ? { enabled } : {}),
      ...(keyword
        ? {
            OR: [
              { code: { contains: keyword, mode: "insensitive" } },
              { name: { contains: keyword, mode: "insensitive" } }
            ]
          }
        : {})
    };

    const [items, total] = await this.prisma.$transaction([
      this.prisma.coupon.findMany({
        where,
        orderBy: [{ createdAt: "desc" }],
        skip: pagination.skip,
        take: pagination.pageSize,
        select: couponSelect
      }),
      this.prisma.coupon.count({ where })
    ]);

    return ok({
      items: items.map(formatCoupon),
      total,
      page: pagination.page,
      pageSize: pagination.pageSize
    });
  }

  async createCoupon(input: unknown, admin: CurrentAdmin): Promise<ApiResponse<unknown>> {
    const request = parseCouponInput(input, false);
    const code = (request.code ?? generateCouponCode()).toUpperCase();
    const name = ensureDefined(request.name, "name");
    const type = ensureDefined(request.type, "type");
    validateCouponDiscountInput(type, request);

    const data: Prisma.CouponUncheckedCreateInput = {
      code,
      name,
      type,
      scope: request.scope ?? CouponScope.CONFERENCE,
      discountAmountCent: request.discountAmountCent,
      discountPercent: request.discountPercent,
      maxDiscountCent: request.maxDiscountCent,
      minAmountCent: request.minAmountCent,
      minQuantity: request.minQuantity,
      totalLimit: request.totalLimit,
      perUserLimit: request.perUserLimit,
      enabled: request.enabled ?? true,
      startAt: request.startAt,
      endAt: request.endAt,
      stackableWithPromotion: request.stackableWithPromotion ?? false,
      conferenceId: request.conferenceId,
      allowedSkuIds: toNullableJsonInput(request.allowedSkuIds)
    };

    const coupon = await catchUniqueConstraint(
      this.prisma.coupon.create({
        data,
        select: couponSelect
      }),
      "coupon code already exists"
    );

    await this.writeAudit(admin, AuditAction.CREATE, "Coupon", coupon.id, "Create coupon", {
      code: coupon.code
    });

    return ok(formatCoupon(coupon));
  }

  async updateCoupon(id: string, input: unknown, admin: CurrentAdmin): Promise<ApiResponse<unknown>> {
    const existing = await this.prisma.coupon.findUnique({
      where: { id },
      select: { id: true, type: true, deletedAt: true, requiresClaim: true }
    });
    if (!existing || existing.deletedAt) {
      throw new NotFoundException("Coupon not found");
    }

    const request = parseCouponInput(input, true);
    const changesLimit = request.perUserLimit !== undefined && request.perUserLimit !== 1;
    if (existing.requiresClaim && changesLimit) throw new ConflictException("定向券须保持每人限用 1 次");
    const nextType = request.type ?? existing.type;
    validateCouponDiscountInput(nextType, request, true);
    const data: Prisma.CouponUncheckedUpdateInput = {
      ...(typeof request.code !== "undefined" ? { code: request.code.toUpperCase() } : {}),
      ...(typeof request.name !== "undefined" ? { name: request.name } : {}),
      ...(typeof request.type !== "undefined" ? { type: request.type } : {}),
      ...(typeof request.scope !== "undefined" ? { scope: request.scope } : {}),
      ...(typeof request.discountAmountCent !== "undefined" ? { discountAmountCent: request.discountAmountCent } : {}),
      ...(typeof request.discountPercent !== "undefined" ? { discountPercent: request.discountPercent } : {}),
      ...(typeof request.maxDiscountCent !== "undefined" ? { maxDiscountCent: request.maxDiscountCent } : {}),
      ...(typeof request.minAmountCent !== "undefined" ? { minAmountCent: request.minAmountCent } : {}),
      ...(typeof request.minQuantity !== "undefined" ? { minQuantity: request.minQuantity } : {}),
      ...(typeof request.totalLimit !== "undefined" ? { totalLimit: request.totalLimit } : {}),
      ...(typeof request.perUserLimit !== "undefined" ? { perUserLimit: request.perUserLimit } : {}),
      ...(typeof request.enabled !== "undefined" ? { enabled: request.enabled } : {}),
      ...(typeof request.startAt !== "undefined" ? { startAt: request.startAt } : {}),
      ...(typeof request.endAt !== "undefined" ? { endAt: request.endAt } : {}),
      ...(typeof request.stackableWithPromotion !== "undefined"
        ? { stackableWithPromotion: request.stackableWithPromotion }
        : {}),
      ...(typeof request.conferenceId !== "undefined" ? { conferenceId: request.conferenceId } : {}),
      ...(typeof request.allowedSkuIds !== "undefined" ? { allowedSkuIds: toNullableJsonInput(request.allowedSkuIds) } : {})
    };

    const coupon = await catchUniqueConstraint(
      this.prisma.coupon.update({
        where: { id, ...(changesLimit ? { requiresClaim: false } : {}) },
        data,
        select: couponSelect
      }),
      "coupon code already exists"
    );

    await this.writeAudit(admin, AuditAction.UPDATE, "Coupon", coupon.id, "Update coupon", {
      code: coupon.code
    });

    return ok(formatCoupon(coupon));
  }

  async deleteCoupon(id: string, admin: CurrentAdmin): Promise<ApiResponse<unknown>> {
    const existing = await this.prisma.coupon.findUnique({
      where: { id },
      select: { id: true, code: true, deletedAt: true }
    });
    if (!existing || existing.deletedAt) throw new NotFoundException("Coupon not found");
    const deletedAt = new Date();
    await this.prisma.coupon.update({
      where: { id },
      data: { enabled: false, deletedAt }
    });
    await this.writeAudit(admin, AuditAction.DELETE, "Coupon", id, "Soft delete coupon", { code: existing.code });
    return ok({ id, deleted: true, deletedAt: deletedAt.toISOString() });
  }

  async listPromotionRules(query: Record<string, unknown>): Promise<ApiResponse<unknown>> {
    const pagination = parsePagination(query);
    const conferenceId = readOptionalString(query, "conferenceId");
    const enabled = readOptionalBoolean(query, "enabled");
    const keyword = readOptionalString(query, "keyword");
    const where: Prisma.PromotionRuleWhereInput = {
      conferenceId: conferenceId || { not: null },
      ...(typeof enabled === "boolean" ? { enabled } : {}),
      ...(keyword ? { name: { contains: keyword, mode: "insensitive" } } : {})
    };

    const [items, total] = await this.prisma.$transaction([
      this.prisma.promotionRule.findMany({
        where,
        orderBy: [{ createdAt: "desc" }],
        skip: pagination.skip,
        take: pagination.pageSize,
        select: promotionRuleSelect
      }),
      this.prisma.promotionRule.count({ where })
    ]);

    return ok({
      items: items.map(formatPromotionRule),
      total,
      page: pagination.page,
      pageSize: pagination.pageSize
    });
  }

  async createPromotionRule(input: unknown, admin: CurrentAdmin): Promise<ApiResponse<unknown>> {
    const request = parsePromotionRuleInput(input, false);
    validatePromotionRuleInput(request);
    const name = ensureDefined(request.name, "name");
    const conferenceId = ensureDefined(request.conferenceId, "conferenceId");
    if (!conferenceId) throw new BadRequestException("满减规则必须选择具体会议");
    await this.ensureConference(conferenceId);
    const discountAmountCent = ensureDefined(request.discountAmountCent, "discountAmountCent");

    const data: Prisma.PromotionRuleUncheckedCreateInput = {
      name,
      type: DiscountType.FULL_REDUCTION,
      conferenceId,
      allowedSkuIds: toNullableJsonInput(request.allowedSkuIds),
      minAmountCent: request.minAmountCent,
      minQuantity: request.minQuantity,
      discountAmountCent,
      enabled: request.enabled ?? true,
      startAt: request.startAt,
      endAt: request.endAt,
      stackableWithCoupon: request.stackableWithCoupon ?? false
    };

    const rule = await this.prisma.promotionRule.create({
      data,
      select: promotionRuleSelect
    });

    await this.writeAudit(admin, AuditAction.CREATE, "PromotionRule", rule.id, "Create promotion rule", {
      name: rule.name
    });

    return ok(formatPromotionRule(rule));
  }

  async updatePromotionRule(id: string, input: unknown, admin: CurrentAdmin): Promise<ApiResponse<unknown>> {
    const existing = await this.prisma.promotionRule.findUnique({
      where: { id },
      select: { id: true, conferenceId: true }
    });
    if (!existing) {
      throw new NotFoundException("Promotion rule not found");
    }

    const request = parsePromotionRuleInput(input, true);
    validatePromotionRuleInput(request);
    const conferenceId = typeof request.conferenceId !== "undefined" ? request.conferenceId : existing.conferenceId;
    if (!conferenceId) throw new BadRequestException("满减规则必须选择具体会议");
    await this.ensureConference(conferenceId);
    const data: Prisma.PromotionRuleUncheckedUpdateInput = {
      ...(typeof request.name !== "undefined" ? { name: request.name } : {}),
      ...(typeof request.conferenceId !== "undefined" ? { conferenceId } : {}),
      ...(typeof request.allowedSkuIds !== "undefined" ? { allowedSkuIds: toNullableJsonInput(request.allowedSkuIds) } : {}),
      ...(typeof request.minAmountCent !== "undefined" ? { minAmountCent: request.minAmountCent } : {}),
      ...(typeof request.minQuantity !== "undefined" ? { minQuantity: request.minQuantity } : {}),
      ...(typeof request.discountAmountCent !== "undefined" ? { discountAmountCent: request.discountAmountCent } : {}),
      ...(typeof request.enabled !== "undefined" ? { enabled: request.enabled } : {}),
      ...(typeof request.startAt !== "undefined" ? { startAt: request.startAt } : {}),
      ...(typeof request.endAt !== "undefined" ? { endAt: request.endAt } : {}),
      ...(typeof request.stackableWithCoupon !== "undefined" ? { stackableWithCoupon: request.stackableWithCoupon } : {})
    };

    const rule = await this.prisma.promotionRule.update({
      where: { id },
      data,
      select: promotionRuleSelect
    });

    await this.writeAudit(admin, AuditAction.UPDATE, "PromotionRule", rule.id, "Update promotion rule", {
      name: rule.name
    });

    return ok(formatPromotionRule(rule));
  }

  private async generateConferenceSlug(title: string): Promise<string> {
    const base = title
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 48) || "conference";
    const suffix = randomBytes(4).toString("hex").slice(0, 6);
    return `${base}-${suffix}`;
  }

  private async ensureConference(id: string) {
    const conference = await this.prisma.conference.findUnique({
      where: { id },
      select: {
        id: true,
        startsAt: true,
        endsAt: true,
        registrationStartsAt: true,
        registrationEndsAt: true
      }
    });
    if (!conference) {
      throw new NotFoundException("Conference not found");
    }
    return conference;
  }

  private async ensureFormDefinition(conferenceId: string): Promise<{ id: string }> {
    await this.ensureConference(conferenceId);
    return this.prisma.formDefinition.upsert({
      where: { conferenceId },
      update: {},
      create: {
        conferenceId,
        title: "报名信息",
        description: null
      },
      select: { id: true }
    });
  }

  private async writeAudit(
    admin: CurrentAdmin,
    action: AuditAction,
    entityType: string,
    entityId: string | null,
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

  private async getRegistrationAuditRows(registration: Prisma.RegistrationGetPayload<{ select: typeof registrationDetailSelect }>) {
    const entityIds = [registration.id, registration.order.id, ...registration.attendees.map((attendee) => attendee.id)];
    return this.prisma.auditLog.findMany({
      where: {
        OR: [
          { entityType: "Registration", entityId: registration.id },
          { entityType: "Order", entityId: registration.order.id },
          { entityType: "RegistrationAttendee", entityId: { in: entityIds } }
        ]
      },
      orderBy: [{ createdAt: "asc" }],
      take: 50,
      select: {
        id: true,
        action: true,
        entityType: true,
        entityId: true,
        summary: true,
        metadataJson: true,
        createdAt: true,
        adminUser: {
          select: {
            username: true,
            displayName: true
          }
        }
      }
    });
  }
}

function ok<TData>(data: TData): ApiResponse<TData> {
  return {
    code: "OK",
    message: "ok",
    data
  };
}

const conferenceListSelect = {
  id: true,
  title: true,
  slug: true,
  coverImageUrl: true,
  summary: true,
  location: true,
  startsAt: true,
  endsAt: true,
  registrationStartsAt: true,
  registrationEndsAt: true,
  status: true,
  sortOrder: true,
  createdAt: true,
  updatedAt: true,
  _count: {
    select: {
      skus: true,
      orders: true,
      registrations: true
    }
  }
} satisfies Prisma.ConferenceSelect;

const conferenceDetailSelect = {
  ...conferenceListSelect,
  checkInEnabled: true,
  checkInStartsAt: true,
  checkInEndsAt: true,
  checkInMethods: true,
  checkInFieldBindings: true,
  groupRegistrationEnabled: true,
  maxTicketsPerOrder: true,
  showRegistrationCount: true,
  showRemainingSeats: true,
  page: {
    select: {
      contentJson: true,
      styleJson: true
    }
  }
} satisfies Prisma.ConferenceSelect;

const skuSelect = {
  id: true,
  conferenceId: true,
  name: true,
  description: true,
  priceCent: true,
  groupPricingJson: true,
  stock: true,
  lockedStock: true,
  soldCount: true,
  status: true,
  saleStartAt: true,
  saleEndAt: true,
  sortOrder: true,
  createdAt: true,
  updatedAt: true
} satisfies Prisma.RegistrationSkuSelect;

const formFieldSelect = {
  id: true,
  formDefinitionId: true,
  label: true,
  fieldKey: true,
  type: true,
  required: true,
  placeholder: true,
  optionsJson: true,
  validationJson: true,
  sortOrder: true,
  enabled: true,
  createdAt: true,
  updatedAt: true
} satisfies Prisma.FormFieldSelect;

const adminUserProfileSelect = {
  id: true,
  realName: true,
  openid: true,
  nickname: true,
  wechatNickname: true,
  wechatAvatarUrl: true,
  phone: true,
  createdAt: true,
  lastActiveAt: true
} satisfies Prisma.UserSelect;

const orderListSelect = {
  paymentMerchantSnapshot: true,
  paymentMerchantRevisionId: true,
  registrationSnapshotJson: true,
  id: true,
  orderNo: true,
  conferenceId: true,
  skuId: true,
  originAmountCent: true,
  discountAmountCent: true,
  payableAmountCent: true,
  paidAmountCent: true,
  status: true,
  attendeeName: true,
  phone: true,
  expiredAt: true,
  paidAt: true,
  createdAt: true,
  adminDeletedAt: true,
  adminDeleteReason: true,
  items: { orderBy: { id: "asc" }, select: { id: true, skuId: true, skuName: true, unitPriceCent: true, quantity: true, totalAmountCent: true } },
  refunds: { where: { status: "SUCCESS" }, select: { amountCent: true } },
  user: { select: adminUserProfileSelect },
  conference: { select: { title: true } },
  sku: { select: { name: true } },
  payments: {
    orderBy: [{ createdAt: "desc" }],
    take: 5,
    select: {
      id: true,
      provider: true,
      status: true,
      outTradeNo: true,
      transactionId: true,
      amountCent: true,
      failedReason: true,
      paidAt: true,
      createdAt: true
    }
  },
  registration: {
    select: {
      id: true,
      registrationNo: true,
      status: true
    }
  }
} satisfies Prisma.OrderSelect;

const orderDetailSelect = {
  ...orderListSelect,
  submittedFormJson: true,
  registrationSnapshotJson: true,
  items: {
    orderBy: { id: "asc" },
    select: {
      id: true,
      skuId: true,
      skuName: true,
      unitPriceCent: true,
      quantity: true,
      totalAmountCent: true
    }
  },
  discounts: {
    orderBy: [{ createdAt: "asc" }],
    select: {
      id: true,
      type: true,
      title: true,
      amountCent: true,
      couponId: true,
      promotionRuleId: true,
      snapshotJson: true,
      createdAt: true
    }
  },
  payments: {
    orderBy: [{ createdAt: "desc" }],
    select: {
      id: true,
      provider: true,
      status: true,
      outTradeNo: true,
      transactionId: true,
      amountCent: true,
      failedReason: true,
      paidAt: true,
      createdAt: true
    }
  },
  registration: {
    select: {
      id: true,
      registrationNo: true,
      status: true
    }
  }
} satisfies Prisma.OrderSelect;

const orderDeleteSelect = {
  id: true,
  orderNo: true,
  status: true,
  payableAmountCent: true,
  paidAmountCent: true,
  expiredAt: true,
  inventoryReservedAt: true,
  paidAt: true,
  createdAt: true,
  items: {
    select: {
      skuId: true,
      quantity: true
    }
  },
  registration: {
    select: {
      id: true,
      registrationNo: true,
      status: true
    }
  },
  payments: {
    orderBy: [{ createdAt: "desc" }],
    select: {
      id: true,
      provider: true,
      status: true,
      amountCent: true,
      failedReason: true,
      createdAt: true,
      paidAt: true
    }
  }
} satisfies Prisma.OrderSelect;

const registrationListSelect = {
  id: true,
  registrationNo: true,
  conferenceId: true,
  skuId: true,
  attendeeName: true,
  phone: true,
  paidAmountCent: true,
  status: true,
  source: true,
  confirmedAt: true,
  adminRemark: true,
  remarkUpdatedAt: true,
  remarkUpdatedBy: true,
  createdAt: true,
  attendees: {
    select: {
      checkInStatus: true
    }
  },
  user: { select: adminUserProfileSelect },
  conference: { select: { title: true } },
  sku: { select: { name: true } },
  order: { select: { orderNo: true } }
} satisfies Prisma.RegistrationSelect;

const testDataRegistrationSelect = {
  id: true,
  registrationNo: true,
  attendeeName: true,
  source: true,
  orderId: true,
  attendees: { select: { skuId: true } },
  order: {
    select: {
      orderNo: true,
      payments: { select: { provider: true, status: true } },
      refunds: { select: { provider: true } }
    }
  }
} satisfies Prisma.RegistrationSelect;

const testDataOrderSelect = {
  id: true,
  orderNo: true,
  status: true,
  registration: { select: { id: true } },
  payments: { select: { provider: true, status: true } },
  refunds: { select: { provider: true } }
} satisfies Prisma.OrderSelect;

const attendeeSelect = {
  id: true,
  skuId: true,
  name: true,
  phone: true,
  company: true,
  title: true,
  formDataJson: true,
  checkInStatus: true,
  checkedInAt: true,
  checkedInBy: true,
  adminRemark: true,
  createdAt: true,
  sku: { select: { name: true } }
} satisfies Prisma.RegistrationAttendeeSelect;

const couponSelect = {
  id: true,
  code: true,
  name: true,
  type: true,
  scope: true,
  discountAmountCent: true,
  discountPercent: true,
  maxDiscountCent: true,
  minAmountCent: true,
  minQuantity: true,
  totalLimit: true,
  perUserLimit: true,
  enabled: true,
  startAt: true,
  endAt: true,
  stackableWithPromotion: true,
  conferenceId: true,
  allowedSkuIds: true,
  createdAt: true,
  updatedAt: true,
  deletedAt: true
} satisfies Prisma.CouponSelect;

const promotionRuleSelect = {
  id: true,
  name: true,
  type: true,
  conferenceId: true,
  allowedSkuIds: true,
  minAmountCent: true,
  minQuantity: true,
  discountAmountCent: true,
  enabled: true,
  startAt: true,
  endAt: true,
  stackableWithCoupon: true,
  createdAt: true,
  updatedAt: true,
  conference: { select: { title: true } }
} satisfies Prisma.PromotionRuleSelect;

const registrationDetailSelect = {
  credentialVersion: true,
  ...registrationListSelect,
  formDataJson: true,
  attendees: {
    orderBy: [{ createdAt: "asc" }],
    select: attendeeSelect
  },
  order: {
    select: {
      id: true,
      orderNo: true,
      status: true,
      originAmountCent: true,
      discountAmountCent: true,
      payableAmountCent: true,
      paidAmountCent: true,
      submittedFormJson: true,
      registrationSnapshotJson: true,
      createdAt: true,
      paidAt: true,
      items: {
        select: {
          id: true,
          skuName: true,
          unitPriceCent: true,
          quantity: true,
          totalAmountCent: true
        }
      },
      discounts: {
        orderBy: [{ createdAt: "asc" }],
        select: {
          id: true,
          type: true,
          title: true,
          amountCent: true,
          couponId: true,
          promotionRuleId: true,
          snapshotJson: true,
          createdAt: true
        }
      },
      payments: {
        orderBy: [{ createdAt: "desc" }],
        select: {
          id: true,
          provider: true,
          status: true,
          outTradeNo: true,
          transactionId: true,
          amountCent: true,
          paidAt: true,
          createdAt: true
        }
      }
    }
  }
} satisfies Prisma.RegistrationSelect;

interface ConferenceListShape {
  id: string;
  title: string;
  slug: string;
  coverImageUrl: string | null;
  summary: string | null;
  location: string | null;
  startsAt: Date;
  endsAt: Date;
  registrationStartsAt: Date | null;
  registrationEndsAt: Date | null;
  status: ConferenceStatus;
  sortOrder: number;
  createdAt: Date;
  updatedAt: Date;
  _count?: {
    skus: number;
    orders: number;
    registrations: number;
  };
}

interface ConferenceDetailShape extends ConferenceListShape {
  checkInEnabled?: boolean;
  checkInStartsAt?: Date | null;
  checkInEndsAt?: Date | null;
  checkInMethods?: Prisma.JsonValue | null;
  checkInFieldBindings?: Prisma.JsonValue | null;
  groupRegistrationEnabled?: boolean;
  maxTicketsPerOrder?: number | null;
  showRegistrationCount?: boolean;
  showRemainingSeats?: boolean;
  page?: {
    contentJson: Prisma.JsonValue;
    styleJson: Prisma.JsonValue | null;
  } | null;
}

function formatConferenceListItem(conference: ConferenceListShape) {
  return {
    id: conference.id,
    title: conference.title,
    subtitle: conference.summary,
    slug: conference.slug,
    coverImage: conference.coverImageUrl,
    location: conference.location,
    startAt: conference.startsAt.toISOString(),
    endAt: conference.endsAt.toISOString(),
    registrationStartsAt: conference.registrationStartsAt?.toISOString() ?? null,
    registrationEndsAt: conference.registrationEndsAt?.toISOString() ?? null,
    status: conference.status,
    sortOrder: conference.sortOrder,
    createdAt: conference.createdAt.toISOString(),
    updatedAt: conference.updatedAt.toISOString(),
    counts: conference._count ?? { skus: 0, orders: 0, registrations: 0 }
  };
}

function formatConferenceDetail(conference: ConferenceDetailShape) {
  return {
    ...formatConferenceListItem(conference),
    checkInEnabled: conference.checkInEnabled ?? false,
    checkInStartsAt: conference.checkInStartsAt?.toISOString() ?? null,
    checkInEndsAt: conference.checkInEndsAt?.toISOString() ?? null,
    checkInMethods: Array.isArray(conference.checkInMethods) ? conference.checkInMethods : [],
    checkInFieldBindings: isRecord(conference.checkInFieldBindings) ? conference.checkInFieldBindings : {},
    groupRegistrationEnabled: conference.groupRegistrationEnabled ?? true,
    maxTicketsPerOrder: conference.maxTicketsPerOrder ?? null,
    showRegistrationCount: conference.showRegistrationCount ?? false,
    showRemainingSeats: conference.showRemainingSeats ?? false,
    contentJson: conference.page?.contentJson ?? {},
    styleJson: conference.page?.styleJson ?? null
  };
}

function formatOrderListItem(order: Prisma.OrderGetPayload<{ select: typeof orderListSelect }>) {
  const latestPayment = order.payments[0] ?? null;
  const merchant = order.paymentMerchantSnapshot && typeof order.paymentMerchantSnapshot === "object" && !Array.isArray(order.paymentMerchantSnapshot) ? order.paymentMerchantSnapshot : {};
  return {
    paymentMerchantId: typeof merchant.merchantId === "string" ? merchant.merchantId : null,
    paymentCompanyName: typeof merchant.companyName === "string" ? merchant.companyName : "北京壹昂智创科技有限公司",
    id: order.id,
    orderNo: order.orderNo,
    conferenceId: order.conferenceId,
    conferenceTitle: order.conference.title,
    skuId: order.skuId,
    skuName: order.sku.name,
    items: orderTicketItems(order),
    adminDeletedAt: order.adminDeletedAt?.toISOString() ?? null,
    adminDeleteReason: order.adminDeleteReason,
    refundedAmountCent: order.refunds.reduce((sum, refund) => sum + refund.amountCent, 0),
    originAmountCent: order.originAmountCent,
    discountAmountCent: order.discountAmountCent,
    payableAmountCent: order.payableAmountCent,
    paidAmountCent: order.paidAmountCent,
    status: order.status,
    paymentStatus: latestPayment?.status ?? null,
    paymentProvider: latestPayment?.provider ?? null,
    outTradeNo: latestPayment?.outTradeNo ?? null,
    transactionId: latestPayment?.transactionId ?? null,
    paymentExceptions: detectPaymentExceptions(order),
    user: formatUserProfile(order.user),
    attendeeName: order.attendeeName,
    phone: order.phone,
    expiredAt: order.expiredAt?.toISOString() ?? null,
    paidAt: order.paidAt?.toISOString() ?? null,
    createdAt: order.createdAt.toISOString()
  };
}

function formatOrderDetail(
  order: Prisma.OrderGetPayload<{ select: typeof orderDetailSelect }>,
  exceptionReviewLogs: Array<{
    id: string;
    summary: string | null;
    metadataJson: Prisma.JsonValue;
    createdAt: Date;
    adminUser: { username: string; displayName: string | null } | null;
  }>
) {
  return {
    ...formatOrderListItem(order),
    submittedFormJson: order.submittedFormJson,
    registrationSnapshotJson: order.registrationSnapshotJson,
    items: orderTicketItems(order),
    discounts: order.discounts.map((discount) => ({
      ...discount,
      createdAt: discount.createdAt.toISOString()
    })),
    payments: order.payments.map((payment) => ({
      ...payment,
      paidAt: payment.paidAt?.toISOString() ?? null,
      createdAt: payment.createdAt.toISOString()
    })),
    registration: order.registration,
    exceptionReviewLogs: exceptionReviewLogs.map((log) => ({
      id: log.id,
      summary: log.summary,
      metadataJson: log.metadataJson,
      adminName: log.adminUser?.displayName ?? log.adminUser?.username ?? "系统",
      createdAt: log.createdAt.toISOString()
    }))
  };
}

function formatRegistrationListItem(registration: Prisma.RegistrationGetPayload<{ select: typeof registrationListSelect }>) {
  const checkInProgress = summarizeCheckIn(registration.attendees);
  return {
    id: registration.id,
    registrationNo: registration.registrationNo,
    conferenceId: registration.conferenceId,
    conferenceTitle: registration.conference.title,
    skuId: registration.skuId,
    skuName: registration.sku.name,
    attendeeName: registration.attendeeName,
    phone: registration.phone,
    paidAmountCent: registration.paidAmountCent,
    status: registration.status,
    source: registration.source,
    complimentary: registration.source === RegistrationSource.ADMIN_COMPLIMENTARY,
    user: formatUserProfile(registration.user),
    orderNo: registration.order.orderNo,
    confirmedAt: registration.confirmedAt.toISOString(),
    adminRemark: registration.adminRemark,
    remarkUpdatedAt: registration.remarkUpdatedAt?.toISOString() ?? null,
    remarkUpdatedBy: registration.remarkUpdatedBy,
    attendeeCount: registration.attendees.length || 1,
    checkInProgress,
    createdAt: registration.createdAt.toISOString()
  };
}

function formatRegistrationDetail(
  registration: Prisma.RegistrationGetPayload<{ select: typeof registrationDetailSelect }>
) {
  return {
    ...formatRegistrationListItem(registration),
    formDataJson: registration.formDataJson,
    attendees: registration.attendees.map(formatAttendee),
    order: {
      ...registration.order,
      createdAt: registration.order.createdAt?.toISOString?.() ?? registration.createdAt.toISOString(),
      paidAt: registration.order.paidAt?.toISOString() ?? null,
      discounts: (registration.order.discounts ?? []).map((discount) => ({
        ...discount,
        createdAt: discount.createdAt?.toISOString?.() ?? registration.createdAt.toISOString()
      })),
      payments: (registration.order.payments ?? []).map((payment) => ({
        ...payment,
        paidAt: payment.paidAt?.toISOString() ?? null,
        createdAt: payment.createdAt.toISOString()
      }))
    }
  };
}

type RegistrationAuditRow = {
  id: string;
  action: AuditAction;
  entityType: string;
  entityId: string | null;
  summary: string | null;
  metadataJson: Prisma.JsonValue;
  createdAt: Date;
  adminUser: { username: string; displayName: string | null } | null;
};

function formatAuditTimelineItem(row: RegistrationAuditRow) {
  return {
    id: row.id,
    action: row.action,
    entityType: row.entityType,
    entityId: row.entityId,
    summary: row.summary,
    metadataJson: row.metadataJson,
    adminName: row.adminUser?.displayName ?? row.adminUser?.username ?? "系统",
    createdAt: row.createdAt.toISOString()
  };
}

function buildRegistrationTimeline(
  registration: Prisma.RegistrationGetPayload<{ select: typeof registrationDetailSelect }>,
  auditLogs: RegistrationAuditRow[]
) {
  const items = [
    {
      type: "ORDER_CREATED",
      title: "创建订单",
      description: registration.order.orderNo,
      createdAt: registration.order.createdAt.toISOString()
    },
    ...registration.order.payments.map((payment) => ({
      type: `PAYMENT_${payment.status}`,
      title: payment.status === PaymentStatus.SUCCESS ? "支付成功" : "支付记录",
      description: `${payment.provider} ${payment.outTradeNo}`,
      createdAt: (payment.paidAt ?? payment.createdAt).toISOString()
    })),
    {
      type: "REGISTRATION_CONFIRMED",
      title: "生成报名",
      description: registration.registrationNo,
      createdAt: registration.confirmedAt.toISOString()
    },
    ...registration.attendees
      .filter((attendee) => attendee.checkedInAt)
      .map((attendee) => ({
        type: "CHECKED_IN",
        title: "签到核销",
        description: attendee.name,
        createdAt: attendee.checkedInAt!.toISOString()
      })),
    ...auditLogs.map((log) => ({
      type: `AUDIT_${log.action}`,
      title: log.summary ?? log.entityType,
      description: log.adminUser?.displayName ?? log.adminUser?.username ?? "系统",
      createdAt: log.createdAt.toISOString()
    }))
  ];

  return items.sort((left, right) => left.createdAt.localeCompare(right.createdAt));
}

function formatAttendee(attendee: Prisma.RegistrationAttendeeGetPayload<{ select: typeof attendeeSelect }>) {
  return {
    id: attendee.id,
    skuId: attendee.skuId,
    skuName: attendee.sku.name,
    name: attendee.name,
    phone: attendee.phone,
    company: attendee.company,
    title: attendee.title,
    formDataJson: attendee.formDataJson,
    checkInStatus: attendee.checkInStatus,
    checkedInAt: attendee.checkedInAt?.toISOString() ?? null,
    checkedInBy: attendee.checkedInBy,
    adminRemark: attendee.adminRemark,
    createdAt: attendee.createdAt.toISOString()
  };
}

function formatCoupon(coupon: Prisma.CouponGetPayload<{ select: typeof couponSelect }>) {
  return {
    ...coupon,
    allowedSkuIds: readAllowedStringArray(coupon.allowedSkuIds),
    startAt: coupon.startAt?.toISOString() ?? null,
    endAt: coupon.endAt?.toISOString() ?? null,
    createdAt: coupon.createdAt.toISOString(),
    updatedAt: coupon.updatedAt.toISOString(),
    deletedAt: coupon.deletedAt?.toISOString() ?? null,
    redemptionCount: 0
  };
}

function formatPromotionRule(rule: Prisma.PromotionRuleGetPayload<{ select: typeof promotionRuleSelect }>) {
  return {
    ...rule,
    allowedSkuIds: readAllowedStringArray(rule.allowedSkuIds),
    startAt: rule.startAt?.toISOString() ?? null,
    endAt: rule.endAt?.toISOString() ?? null,
    createdAt: rule.createdAt.toISOString(),
    updatedAt: rule.updatedAt.toISOString(),
    conferenceTitle: rule.conference?.title ?? null
  };
}

function generateAdminOrderNo(now: Date): string {
  const date = now.toISOString().slice(0, 10).replaceAll("-", "");
  const randomPart = randomBytes(4).toString("hex").toUpperCase();
  return `ADM${date}${randomPart}`;
}

function summarizeCheckIn(attendees: Array<{ checkInStatus: CheckInStatus }>) {
  return {
    total: attendees.length,
    checkedIn: attendees.filter((item) => item.checkInStatus === CheckInStatus.CHECKED_IN).length,
    pending: attendees.filter((item) => item.checkInStatus === CheckInStatus.PENDING).length,
    notRequired: attendees.filter((item) => item.checkInStatus === CheckInStatus.NOT_REQUIRED).length
  };
}

function formatUserProfile(user: Prisma.UserGetPayload<{ select: typeof adminUserProfileSelect }> | null) {
  if (!user) {
    return null;
  }

  return {
    id: user.id,
    realName: user.realName,
    openid: user.openid,
    nickname: user.nickname,
    wechatNickname: user.wechatNickname,
    wechatAvatarUrl: user.wechatAvatarUrl,
    phone: user.phone,
    registeredAt: user.createdAt.toISOString(),
    lastActiveAt: user.lastActiveAt?.toISOString() ?? null
  };
}

function parseConferenceInput(input: unknown, partial: boolean) {
  const body = readObject(input);
  const title = partial ? readOptionalString(body, "title") : readRequiredString(body, "title");
  const startAt = partial ? readOptionalDate(body, "startAt") : readRequiredDate(body, "startAt");
  const endAt = partial ? readOptionalDate(body, "endAt") : readRequiredDate(body, "endAt");

  return {
    title,
    slug: readOptionalString(body, "slug"),
    subtitle: readOptionalString(body, "subtitle"),
    coverImage: readOptionalString(body, "coverImage"),
    startAt,
    endAt,
    registrationStartsAt: readOptionalNullableDate(body, "registrationStartsAt"),
    registrationEndsAt: readOptionalNullableDate(body, "registrationEndsAt"),
    location: readOptionalString(body, "location"),
    status: readOptionalEnum(body, "status", ConferenceStatus),
    groupRegistrationEnabled: readOptionalBoolean(body, "groupRegistrationEnabled"),
    maxTicketsPerOrder: readOptionalNullableNonNegativeInt(body, "maxTicketsPerOrder"),
    showRegistrationCount: readOptionalBoolean(body, "showRegistrationCount"),
    showRemainingSeats: readOptionalBoolean(body, "showRemainingSeats"),
    sortOrder: readOptionalNonNegativeInt(body, "sortOrder"),
    contentJson: readConferenceContent(body),
    styleJson: readOptionalJsonObject(body, "styleJson")
  };
}

function readConferenceContent(body: Record<string, unknown>): Prisma.InputJsonObject | undefined {
  const content = readOptionalJsonObject(body, "contentJson");
  if (!content || !Object.hasOwn(content, "detailContact")) return content;

  const { detailContact, ...otherContent } = content;
  const error = validateConferenceDetailContact(detailContact);
  if (error) throw new BadRequestException(error);

  const contact = normalizeConferenceDetailContact(content);
  return contact.phone || contact.wechatId || contact.qrImageUrl
    ? { ...otherContent, detailContact: { ...contact } }
    : otherContent;
}

function validateConferenceDateInput(
  request: ReturnType<typeof parseConferenceInput>,
  existing?: {
    startsAt: Date;
    endsAt: Date;
    registrationStartsAt: Date | null;
    registrationEndsAt: Date | null;
  }
): void {
  const startAt = request.startAt ?? existing?.startsAt;
  const endAt = request.endAt ?? existing?.endsAt;
  if (startAt && endAt && startAt >= endAt) {
    throw new BadRequestException("会议开始时间必须早于会议结束时间");
  }

  const registrationChanged =
    typeof request.registrationStartsAt !== "undefined"
    || typeof request.registrationEndsAt !== "undefined";
  if (!registrationChanged) return;

  const registrationStartsAt = typeof request.registrationStartsAt !== "undefined"
    ? request.registrationStartsAt
    : existing?.registrationStartsAt;
  const registrationEndsAt = typeof request.registrationEndsAt !== "undefined"
    ? request.registrationEndsAt
    : existing?.registrationEndsAt;
  if (Boolean(registrationStartsAt) !== Boolean(registrationEndsAt)) {
    throw new BadRequestException("报名开始和截止时间必须同时填写，或同时留空");
  }
  if (registrationStartsAt && registrationEndsAt && registrationStartsAt >= registrationEndsAt) {
    throw new BadRequestException("报名开始时间必须早于报名截止时间");
  }
}

function parseCheckInConfigInput(
  body: Record<string, unknown>,
  conference: Prisma.ConferenceGetPayload<{
    include: {
      formDefinition: {
        include: {
          fields: true;
        };
      };
    };
  }>
) {
  const checkInEnabled = readOptionalBoolean(body, "checkInEnabled") ?? conference.checkInEnabled;
  const checkInStartsAt = readOptionalNullableDate(body, "checkInStartsAt") ?? conference.checkInStartsAt;
  const checkInEndsAt = readOptionalNullableDate(body, "checkInEndsAt") ?? conference.checkInEndsAt;
  if (checkInStartsAt && checkInEndsAt && checkInStartsAt >= checkInEndsAt) {
    throw new BadRequestException("签到开始时间必须早于结束时间");
  }

  const checkInMethods = Object.hasOwn(body, "checkInMethods")
    ? readCheckInMethodsFromBody(body)
    : readStoredCheckInMethods(conference.checkInMethods, checkInEnabled);
  const checkInFieldBindings = Object.hasOwn(body, "checkInFieldBindings")
    ? readCheckInFieldBindingsFromBody(body)
    : readStoredFieldBindings(conference.checkInFieldBindings);
  const fields = conference.formDefinition?.fields.filter((field) => field.enabled) ?? [];
  validateCheckInBindings(checkInEnabled, checkInMethods, checkInFieldBindings, fields);

  return {
    checkInEnabled,
    checkInStartsAt,
    checkInEndsAt,
    checkInMethods: checkInEnabled ? checkInMethods : [],
    checkInFieldBindings
  };
}

function readCheckInMethodsFromBody(body: Record<string, unknown>): CheckinMethod[] {
  const value = body.checkInMethods;
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) {
    throw new BadRequestException("checkInMethods must be an array of strings");
  }
  const allowed: CheckinMethod[] = ["QR_SCAN", "SELF_PHONE_NAME", "SELF_CUSTOM_FIELDS", "ADMIN_MANUAL"];
  const methods = [...new Set(value as string[])];
  for (const method of methods) {
    if (!allowed.includes(method as CheckinMethod)) {
      throw new BadRequestException("checkInMethods contains unsupported method");
    }
  }
  return methods as CheckinMethod[];
}

function readStoredCheckInMethods(value: Prisma.JsonValue | null, enabled: boolean): CheckinMethod[] {
  if (!enabled) return [];
  const parsed = Array.isArray(value) ? value.filter((item): item is CheckinMethod => typeof item === "string" && ["QR_SCAN", "SELF_PHONE_NAME", "SELF_CUSTOM_FIELDS", "ADMIN_MANUAL"].includes(item)) : [];
  return parsed.length > 0 ? parsed : ["QR_SCAN", "ADMIN_MANUAL"];
}

function readCheckInFieldBindingsFromBody(body: Record<string, unknown>) {
  const value = body.checkInFieldBindings;
  if (!isRecord(value)) {
    throw new BadRequestException("checkInFieldBindings must be a JSON object");
  }
  return {
    phoneFieldKey: readOptionalString(value, "phoneFieldKey") ?? null,
    nameFieldKey: readOptionalString(value, "nameFieldKey") ?? null,
    customFieldKeys: readOptionalStringArray(value, "customFieldKeys")
  };
}

function readStoredFieldBindings(value: Prisma.JsonValue | null) {
  const source = isRecord(value) ? value : {};
  return {
    phoneFieldKey: typeof source.phoneFieldKey === "string" ? source.phoneFieldKey : null,
    nameFieldKey: typeof source.nameFieldKey === "string" ? source.nameFieldKey : null,
    customFieldKeys: Array.isArray(source.customFieldKeys) ? source.customFieldKeys.filter((item): item is string => typeof item === "string") : []
  };
}

function validateCheckInBindings(
  enabled: boolean,
  methods: CheckinMethod[],
  bindings: { phoneFieldKey: string | null; nameFieldKey: string | null; customFieldKeys: string[] },
  fields: Array<{ fieldKey: string; label: string; type: FormFieldType }>
) {
  if (!enabled) return;
  if (methods.length === 0) {
    throw new BadRequestException("启用签到时至少选择一种签到方式");
  }
  if (methods.includes("SELF_PHONE_NAME")) {
    if (!bindings.phoneFieldKey || !fields.some((field) => field.fieldKey === bindings.phoneFieldKey)) {
      throw new BadRequestException("当前报名表单未配置手机号字段，无法启用手机号核销");
    }
    if (!bindings.nameFieldKey || !fields.some((field) => field.fieldKey === bindings.nameFieldKey)) {
      throw new BadRequestException("当前报名表单未配置姓名字段，无法启用姓名核销");
    }
  }
  if (methods.includes("SELF_CUSTOM_FIELDS")) {
    if (bindings.customFieldKeys.length === 0) {
      throw new BadRequestException("启用自定义字段核销时至少选择一个报名字段");
    }
    const fieldKeys = new Set(fields.map((field) => field.fieldKey));
    const missing = bindings.customFieldKeys.find((fieldKey) => !fieldKeys.has(fieldKey));
    if (missing) {
      throw new BadRequestException(`核验字段 ${missing} 不属于当前会议报名表单`);
    }
  }
}

function readGroupPricing(value: unknown, priceCent: number): GroupTicketPricing | null {
  try { return parseGroupTicketPricing(value, priceCent); }
  catch (error) { throw new BadRequestException(error instanceof Error ? error.message : "团体票规则不正确"); }
}

function parseSkuInput(input: unknown, partial: boolean, allocatedStock = 0) {
  const body = readObject(input);
  const stock = partial ? readOptionalNonNegativeInt(body, "stock") : readRequiredNonNegativeInt(body, "stock");
  if (typeof stock === "number" && stock < allocatedStock) {
    throw new BadRequestException("stock cannot be less than soldCount plus lockedStock");
  }

  return {
    name: partial ? readOptionalString(body, "name") : readRequiredString(body, "name"),
    description: readOptionalString(body, "description"),
    priceCent: partial ? readOptionalNonNegativeInt(body, "priceCent") : readRequiredNonNegativeInt(body, "priceCent"),
    stock,
    status: readOptionalEnum(body, "status", RegistrationSkuStatus),
    saleStartAt: readOptionalNullableDate(body, "saleStartAt"),
    saleEndAt: readOptionalNullableDate(body, "saleEndAt"),
    sortOrder: readOptionalNonNegativeInt(body, "sortOrder")
  };
}

function parseFormFieldInput(input: unknown, partial: boolean, existing?: { type: FormFieldType; optionsJson: Prisma.JsonValue | null }) {
  const body = readObject(input);
  const type = partial ? readOptionalEnum(body, "type", FormFieldType) : readRequiredEnum(body, "type", FormFieldType);
  const optionTypes: FormFieldType[] = [FormFieldType.SELECT, FormFieldType.RADIO, FormFieldType.CHECKBOX];
  const effectiveType = type ?? existing?.type;
  const optionsProvided = Object.hasOwn(body, "optionsJson");
  let optionsJson = readOptionalJsonArray(body, "optionsJson");

  if (effectiveType && optionTypes.includes(effectiveType)) {
    const existingOptions = Array.isArray(existing?.optionsJson) ? existing.optionsJson : [];
    const shouldValidateOptions = !partial || optionsProvided || type !== undefined;
    const candidateOptions = optionsJson ?? existingOptions;
    if (shouldValidateOptions && candidateOptions.length === 0) {
      throw new BadRequestException("下拉、单选、多选字段至少需要一个选项");
    }
    if (optionsProvided) optionsJson = candidateOptions as Prisma.InputJsonArray;
  } else if (effectiveType) {
    if (optionsProvided && (optionsJson?.length ?? 0) > 0) {
      throw new BadRequestException("非选项型字段不能保存选项内容");
    }
    if (!partial || optionsProvided || type !== undefined) {
      optionsJson = [];
    }
  }

  return {
    label: partial ? readOptionalString(body, "label") : readRequiredString(body, "label"),
    fieldKey: partial ? readOptionalString(body, "fieldKey") : readRequiredString(body, "fieldKey"),
    type,
    required: readOptionalBoolean(body, "required"),
    placeholder: readOptionalString(body, "placeholder"),
    optionsJson,
    validationJson: readOptionalJsonObject(body, "validationJson"),
    sortOrder: readOptionalNonNegativeInt(body, "sortOrder"),
    enabled: readOptionalBoolean(body, "enabled")
  };
}

function orderDeleteBlockReason(order: Prisma.OrderGetPayload<{ select: typeof orderDeleteSelect }>): string | null {
  if (order.status !== OrderStatus.PENDING) {
    return "仅待支付订单可关闭";
  }
  if (order.registration) {
    return "已生成报名记录的订单不能关闭";
  }
  if (order.payments.some((payment) => payment.status === PaymentStatus.SUCCESS)) {
    return "存在成功支付流水的订单不能关闭";
  }
  if (order.payments.some((payment) => payment.provider === PaymentProvider.WECHAT)) {
    return "该订单已发起微信预支付，请等待系统完成查单和关单后自动关闭";
  }
  return null;
}

function isMockRegistrationCleanupCandidate(
  registration: Prisma.RegistrationGetPayload<{ select: typeof testDataRegistrationSelect }>
): boolean {
  return registration.source === RegistrationSource.PAYMENT
    && registration.order.payments.length > 0
    && registration.order.payments.every((payment) => payment.provider === PaymentProvider.MOCK)
    && registration.order.refunds.every((refund) => refund.provider !== PaymentProvider.WECHAT);
}

function isStandaloneMockOrderCleanupCandidate(
  order: Prisma.OrderGetPayload<{ select: typeof testDataOrderSelect }>
): boolean {
  const hasOnlyMockPayments = order.payments.length > 0
    && order.payments.every((payment) => payment.provider === PaymentProvider.MOCK);
  const isEmptyUnpaidOrder = order.payments.length === 0
    && ([OrderStatus.PENDING, OrderStatus.CANCELLED, OrderStatus.CLOSED] as OrderStatus[]).includes(order.status);
  return !order.registration
    && (hasOnlyMockPayments || isEmptyUnpaidOrder)
    && order.refunds.every((refund) => refund.provider !== PaymentProvider.WECHAT);
}

function sanitizeDeleteFilters(query: Record<string, unknown>): Prisma.InputJsonObject {
  const allowed = ["keyword", "conferenceId", "skuId", "status", "paymentStatus", "onlyExceptions"];
  return Object.fromEntries(allowed.map((key) => [key, typeof query[key] === "string" || typeof query[key] === "boolean" ? query[key] : null]));
}

function parseRegistrationWhere(query: Record<string, unknown>): Prisma.RegistrationWhereInput {
  const conferenceId = readOptionalString(query, "conferenceId");
  const status = readOptionalEnum(query, "status", RegistrationStatus);
  const keyword = readOptionalString(query, "keyword");
  return {
    ...(conferenceId ? { conferenceId } : {}),
    ...(status ? { status } : {}),
    ...(keyword
      ? {
          OR: [
            { registrationNo: { contains: keyword, mode: "insensitive" } },
            { attendeeName: { contains: keyword, mode: "insensitive" } },
            { phone: { contains: keyword, mode: "insensitive" } },
            { order: { orderNo: { contains: keyword, mode: "insensitive" } } }
          ]
        }
      : {})
  };
}

function readRegistrationRemark(input: unknown): string | null {
  const body = readObject(input);
  const value = body.adminRemark;
  if (value === null || typeof value === "undefined") {
    return null;
  }

  if (typeof value !== "string") {
    throw new BadRequestException("adminRemark must be a string");
  }

  const trimmed = value.trim();
  if (trimmed.length > 2000) {
    throw new BadRequestException("adminRemark is too long");
  }

  return trimmed.length > 0 ? trimmed : null;
}

function deriveRegistrationProfilePatch(formData: Prisma.InputJsonObject, currentName: string, currentPhone: string) {
  const attendeeName = readFirstStringValue(formData, ["attendeeName", "name", "姓名"]) ?? currentName;
  const phone = readFirstStringValue(formData, ["phone", "mobile", "手机号"]) ?? currentPhone;
  return { attendeeName, phone };
}

function deriveAttendeeProfilePatch(
  formData: Prisma.InputJsonObject,
  attendee: { name: string; phone: string; company: string | null; title: string | null } | undefined
) {
  return {
    name: readFirstStringValue(formData, ["attendeeName", "name", "姓名"]) ?? attendee?.name,
    phone: readFirstStringValue(formData, ["phone", "mobile", "手机号"]) ?? attendee?.phone,
    company: readFirstStringValue(formData, ["company", "公司", "单位"]) ?? attendee?.company,
    title: readFirstStringValue(formData, ["title", "position", "职位"]) ?? attendee?.title
  };
}

function readFirstStringValue(formData: Prisma.InputJsonObject, keys: string[]): string | undefined {
  for (const key of keys) {
    const value = formData[key];
    if (typeof value === "string" && value.trim()) return value.trim();
    if (typeof value === "number") return String(value);
  }
  return undefined;
}

function parseCouponInput(input: unknown, partial: boolean) {
  const body = readObject(input);
  return {
    code: readOptionalString(body, "code"),
    name: partial ? readOptionalString(body, "name") : readRequiredString(body, "name"),
    type: partial ? readOptionalEnum(body, "type", CouponType) : readRequiredEnum(body, "type", CouponType),
    scope: readOptionalEnum(body, "scope", CouponScope),
    discountAmountCent: readOptionalNullableNonNegativeInt(body, "discountAmountCent"),
    discountPercent: readOptionalNullableBasisPoints(body, "discountPercent"),
    maxDiscountCent: readOptionalNullableNonNegativeInt(body, "maxDiscountCent"),
    minAmountCent: readOptionalNullableNonNegativeInt(body, "minAmountCent"),
    minQuantity: readOptionalNullableNonNegativeInt(body, "minQuantity"),
    totalLimit: readOptionalNullableNonNegativeInt(body, "totalLimit"),
    perUserLimit: readOptionalNullableNonNegativeInt(body, "perUserLimit"),
    enabled: readOptionalBoolean(body, "enabled"),
    startAt: readOptionalNullableDate(body, "startAt"),
    endAt: readOptionalNullableDate(body, "endAt"),
    stackableWithPromotion: readOptionalBoolean(body, "stackableWithPromotion"),
    conferenceId: readOptionalNullableString(body, "conferenceId"),
    allowedSkuIds: readOptionalNullableStringArray(body, "allowedSkuIds")
  };
}

function generateCouponCode(): string {
  return `AUTO${Date.now()}${randomBytes(4).toString("hex").toUpperCase()}`;
}

function parsePromotionRuleInput(input: unknown, partial: boolean) {
  const body = readObject(input);
  return {
    name: partial ? readOptionalString(body, "name") : readRequiredString(body, "name"),
    conferenceId: readOptionalNullableString(body, "conferenceId"),
    allowedSkuIds: readOptionalNullableStringArray(body, "allowedSkuIds"),
    minAmountCent: readOptionalNullableNonNegativeInt(body, "minAmountCent"),
    minQuantity: readOptionalNullableNonNegativeInt(body, "minQuantity"),
    discountAmountCent: partial
      ? readOptionalNonNegativeInt(body, "discountAmountCent")
      : readRequiredNonNegativeInt(body, "discountAmountCent"),
    enabled: readOptionalBoolean(body, "enabled"),
    startAt: readOptionalNullableDate(body, "startAt"),
    endAt: readOptionalNullableDate(body, "endAt"),
    stackableWithCoupon: readOptionalBoolean(body, "stackableWithCoupon")
  };
}

function validateCouponDiscountInput(
  type: CouponType,
  request: ReturnType<typeof parseCouponInput>,
  partial = false
): void {
  if (type === CouponType.AMOUNT && !partial && typeof request.discountAmountCent !== "number") {
    throw new BadRequestException("discountAmountCent is required for amount coupon");
  }
  if (type === CouponType.PERCENT && !partial && typeof request.discountPercent !== "number") {
    throw new BadRequestException("discountPercent is required for percent coupon");
  }
  if (typeof request.startAt !== "undefined" && typeof request.endAt !== "undefined" && request.startAt && request.endAt) {
    ensureDateRange(request.startAt, request.endAt);
  }
}

function validatePromotionRuleInput(request: ReturnType<typeof parsePromotionRuleInput>): void {
  if (typeof request.startAt !== "undefined" && typeof request.endAt !== "undefined" && request.startAt && request.endAt) {
    ensureDateRange(request.startAt, request.endAt);
  }
}

function ensureDateRange(startAt: Date, endAt: Date): void {
  if (startAt > endAt) {
    throw new BadRequestException("startAt must be before endAt");
  }
}

function parsePagination(query: Record<string, unknown>) {
  const page = parsePositiveInt(query.page, DEFAULT_PAGE);
  const pageSize = Math.min(parsePositiveInt(query.pageSize, DEFAULT_PAGE_SIZE), MAX_PAGE_SIZE);
  return {
    page,
    pageSize,
    skip: (page - 1) * pageSize
  };
}

function parsePositiveInt(value: unknown, fallback: number): number {
  if (typeof value !== "string" && typeof value !== "number") {
    return fallback;
  }
  const parsed = Number.parseInt(String(value), 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function readObject(input: unknown): Record<string, unknown> {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new BadRequestException("Request body must be a JSON object");
  }
  return input as Record<string, unknown>;
}

function readRequiredString(input: Record<string, unknown>, field: string): string {
  const value = input[field];
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new BadRequestException(`${field} is required`);
  }
  return value.trim();
}

function readOptionalString(input: Record<string, unknown>, field: string): string | undefined {
  if (!Object.hasOwn(input, field) || input[field] === null) {
    return undefined;
  }
  const value = input[field];
  if (typeof value !== "string") {
    throw new BadRequestException(`${field} must be a string`);
  }
  return value.trim();
}

function readOptionalNullableString(input: Record<string, unknown>, field: string): string | null | undefined {
  if (!Object.hasOwn(input, field)) {
    return undefined;
  }
  if (input[field] === null || input[field] === "") {
    return null;
  }
  return readOptionalString(input, field);
}

function readRequiredDate(input: Record<string, unknown>, field: string): Date {
  const value = readOptionalDate(input, field);
  if (!value) {
    throw new BadRequestException(`${field} is required`);
  }
  return value;
}

function readOptionalDate(input: Record<string, unknown>, field: string): Date | undefined {
  if (!Object.hasOwn(input, field)) {
    return undefined;
  }
  const value = input[field];
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new BadRequestException(`${field} must be an ISO date string`);
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new BadRequestException(`${field} must be an ISO date string`);
  }
  return date;
}

function readOptionalNullableDate(input: Record<string, unknown>, field: string): Date | null | undefined {
  if (!Object.hasOwn(input, field)) {
    return undefined;
  }
  if (input[field] === null || input[field] === "") {
    return null;
  }
  return readOptionalDate(input, field);
}

function readRequiredNonNegativeInt(input: Record<string, unknown>, field: string): number {
  const value = readOptionalNonNegativeInt(input, field);
  if (typeof value !== "number") {
    throw new BadRequestException(`${field} is required`);
  }
  return value;
}

function readOptionalNonNegativeInt(input: Record<string, unknown>, field: string): number | undefined {
  if (!Object.hasOwn(input, field)) {
    return undefined;
  }
  const value = input[field];
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
    throw new BadRequestException(`${field} must be a non-negative integer`);
  }
  return value;
}

function readOptionalNullableNonNegativeInt(input: Record<string, unknown>, field: string): number | null | undefined {
  if (!Object.hasOwn(input, field)) {
    return undefined;
  }
  if (input[field] === null || input[field] === "") {
    return null;
  }
  return readOptionalNonNegativeInt(input, field);
}

function readOptionalNullableBasisPoints(input: Record<string, unknown>, field: string): number | null | undefined {
  if (!Object.hasOwn(input, field)) {
    return undefined;
  }
  if (input[field] === null || input[field] === "") {
    return null;
  }
  const value = input[field];
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > 10000) {
    throw new BadRequestException(`${field} must be an integer between 1 and 10000`);
  }
  return value;
}

function readOptionalNullableStringArray(input: Record<string, unknown>, field: string): Prisma.InputJsonArray | null | undefined {
  if (!Object.hasOwn(input, field)) {
    return undefined;
  }
  const value = input[field];
  if (value === null || value === "") {
    return null;
  }
  if (!Array.isArray(value) || !value.every((item) => typeof item === "string")) {
    throw new BadRequestException(`${field} must be an array of strings`);
  }
  return value;
}

function readOptionalStringArray(input: Record<string, unknown>, field: string): string[] {
  if (!Object.hasOwn(input, field) || input[field] === null) {
    return [];
  }
  const value = input[field];
  if (!Array.isArray(value) || !value.every((item) => typeof item === "string")) {
    throw new BadRequestException(`${field} must be an array of strings`);
  }
  return value.map((item) => item.trim()).filter(Boolean);
}

function readAllowedStringArray(value: Prisma.JsonValue | null): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

function toNullableJsonInput(value: Prisma.InputJsonArray | null | undefined) {
  if (typeof value === "undefined") {
    return undefined;
  }
  return value === null ? Prisma.DbNull : value;
}

function ensureDefined<T>(value: T | undefined, field: string): T {
  if (typeof value === "undefined") {
    throw new BadRequestException(`${field} is required`);
  }
  return value;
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readOptionalBoolean(input: Record<string, unknown>, field: string): boolean | undefined {
  if (!Object.hasOwn(input, field)) {
    return undefined;
  }
  const value = input[field];
  if (typeof value !== "boolean") {
    throw new BadRequestException(`${field} must be a boolean`);
  }
  return value;
}

function readRequiredEnum<T extends Record<string, string>>(input: Record<string, unknown>, field: string, enumObject: T): T[keyof T] {
  const value = readOptionalEnum(input, field, enumObject);
  if (!value) {
    throw new BadRequestException(`${field} is required`);
  }
  return value;
}

function readOptionalEnum<T extends Record<string, string>>(
  input: Record<string, unknown>,
  field: string,
  enumObject: T
): T[keyof T] | undefined {
  if (!Object.hasOwn(input, field)) {
    return undefined;
  }
  const value = input[field];
  if (typeof value !== "string" || !Object.values(enumObject).includes(value)) {
    throw new BadRequestException(`${field} is invalid`);
  }
  return value as T[keyof T];
}

function readOptionalJsonObject(input: Record<string, unknown>, field: string): Prisma.InputJsonObject | undefined {
  if (!Object.hasOwn(input, field)) {
    return undefined;
  }
  const value = input[field];
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new BadRequestException(`${field} must be a JSON object`);
  }
  return value as Prisma.InputJsonObject;
}

function readOptionalJsonArray(input: Record<string, unknown>, field: string): Prisma.InputJsonArray | undefined {
  if (!Object.hasOwn(input, field)) {
    return undefined;
  }
  const value = input[field];
  if (!Array.isArray(value)) {
    throw new BadRequestException(`${field} must be an array`);
  }
  return value as Prisma.InputJsonArray;
}
