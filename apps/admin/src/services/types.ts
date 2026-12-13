import type { GroupTicketPricing } from "@conference/shared";

export interface ApiList<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface AdminUser {
  id: string;
  username: string;
  displayName: string | null;
  permissions?: string[];
  conferenceScopeMode?: "ALL" | "ASSIGNED";
  conferenceIds?: string[];
  externalBoardIds?: string[];
}

export interface Conference {
  id: string;
  title: string;
  subtitle: string | null;
  slug: string;
  coverImage: string | null;
  location: string | null;
  startAt: string;
  endAt: string;
  registrationStartsAt: string | null;
  registrationEndsAt: string | null;
  status: "DRAFT" | "PUBLISHED" | "CLOSED" | "ARCHIVED";
  sortOrder: number;
  checkInEnabled: boolean;
  checkInStartsAt: string | null;
  checkInEndsAt: string | null;
  checkInMethods: string[];
  checkInFieldBindings: Record<string, unknown>;
  groupRegistrationEnabled: boolean;
  maxTicketsPerOrder: number | null;
  showRegistrationCount?: boolean;
  showRemainingSeats?: boolean;
  contentJson?: Record<string, unknown>;
  styleJson?: Record<string, unknown> | null;
  counts?: {
    skus: number;
    orders: number;
    registrations: number;
  };
}

export interface Sku {
  id: string;
  conferenceId: string;
  name: string;
  description: string | null;
  priceCent: number;
  groupPricingJson?: GroupTicketPricing | null;
  stock: number;
  lockedStock: number;
  soldCount: number;
  status: "ACTIVE" | "INACTIVE";
  saleStartAt: string | null;
  saleEndAt: string | null;
  sortOrder: number;
}

export interface FormField {
  id: string;
  label: string;
  fieldKey: string;
  type: "TEXT" | "TEXTAREA" | "PHONE" | "EMAIL" | "SELECT" | "RADIO" | "CHECKBOX" | "DATE";
  required: boolean;
  placeholder: string | null;
  optionsJson: unknown[] | null;
  validationJson: Record<string, unknown> | null;
  sortOrder: number;
  enabled: boolean;
}

export interface AdminWechatUser {
  id: string;
  realName?: string | null;
  openid: string | null;
  nickname: string | null;
  wechatNickname: string | null;
  wechatAvatarUrl: string | null;
  phone: string | null;
  registeredAt: string;
  lastActiveAt: string | null;
}

export interface AdminPayment {
  id?: string;
  provider: string;
  status: string;
  outTradeNo: string;
  transactionId: string | null;
  amountCent?: number;
  paidAt?: string | null;
  createdAt?: string;
}

export interface PaymentExceptionItem {
  code: string;
  level: "warning" | "danger";
  message: string;
}

export interface AdminOrder {
  id: string;
  paymentCompanyName?: string;
  paymentMerchantId?: string | null;
  orderNo: string;
  conferenceId: string;
  conferenceTitle: string;
  skuId: string;
  skuName: string;
  items: AdminOrderTicket[];
  adminDeletedAt: string | null;
  adminDeleteReason: string | null;
  refundedAmountCent: number;
  originAmountCent: number;
  discountAmountCent: number;
  payableAmountCent: number;
  paidAmountCent: number | null;
  status: string;
  paymentStatus: string | null;
  paymentProvider: string | null;
  outTradeNo: string | null;
  transactionId: string | null;
  paymentExceptions: PaymentExceptionItem[];
  user: AdminWechatUser | null;
  attendeeName: string | null;
  phone: string | null;
  paidAt: string | null;
  createdAt: string;
}

export interface AdminOrderTicket {
  id: string; skuId: string; skuName: string; unitPriceCent: number; quantity: number; totalAmountCent: number;
  pricingMode?: "PACKAGE";
}

export interface AdminOrderSummary {
  orderCount: number; paidOrderCount: number; payableAmountCent: number; discountAmountCent: number;
  paidAmountCent: number; refundedAmountCent: number; netPaidAmountCent: number;
}

export interface AdminOrderDetail extends AdminOrder {
  submittedFormJson: Record<string, unknown>;
  registrationSnapshotJson: Record<string, unknown> | null;
  discounts: AdminOrderDiscount[];
  payments: AdminPayment[];
  registration: {
    id: string;
    registrationNo: string;
    status: string;
  } | null;
  exceptionReviewLogs: Array<{
    id: string;
    summary: string | null;
    metadataJson: Record<string, unknown> | null;
    adminName: string;
    createdAt: string;
  }>;
}

export interface AdminOrderDiscount {
  id: string;
  type: "FULL_REDUCTION" | "COUPON";
  title: string;
  amountCent: number;
  couponId: string | null;
  promotionRuleId: string | null;
  snapshotJson: Record<string, unknown> | null;
  createdAt: string;
}

export interface AdminRegistration {
  id: string;
  registrationNo: string;
  conferenceTitle: string;
  skuName: string;
  attendeeName: string;
  phone: string;
  paidAmountCent: number;
  status: string;
  source: "PAYMENT" | "ADMIN_COMPLIMENTARY" | string;
  complimentary: boolean;
  user: AdminWechatUser | null;
  orderNo: string;
  confirmedAt: string;
  adminRemark: string | null;
  remarkUpdatedAt: string | null;
  remarkUpdatedBy: string | null;
  attendeeCount: number;
  checkInProgress: {
    total: number;
    checkedIn: number;
    pending: number;
    notRequired: number;
  };
  createdAt: string;
}

export interface ConferenceTestDataCleanupPreview {
  conferenceId: string;
  conferenceTitle: string;
  mockRegistrations: {
    count: number;
    items: Array<{
      id: string;
      registrationNo: string;
      attendeeName: string;
      orderId: string;
      orderNo: string;
      attendees: Array<{ skuId: string }>;
    }>;
  };
  standaloneMockOrders: {
    count: number;
    items: Array<{ id: string; orderNo: string }>;
  };
  protectedRecords: {
    count: number;
    orderNos: string[];
    reason: string;
  };
}

export interface ConferenceTestDataCleanupResult {
  conferenceId: string;
  conferenceTitle: string;
  deletedRegistrations: number;
  deletedOrders: number;
  protectedRecords: number;
}

export interface AdminRegistrationDetail extends AdminRegistration {
  formDataJson: Record<string, unknown>;
  attendees: AdminRegistrationAttendee[];
  order: {
    id?: string;
    orderNo: string;
    status: string;
    originAmountCent?: number;
    discountAmountCent?: number;
    payableAmountCent: number;
    paidAmountCent: number | null;
    submittedFormJson?: Record<string, unknown>;
    registrationSnapshotJson?: Record<string, unknown> | null;
    createdAt?: string;
    paidAt: string | null;
    items?: Array<{
      id: string;
      skuName: string;
      unitPriceCent: number;
      quantity: number;
      totalAmountCent: number;
    }>;
    discounts?: AdminOrderDiscount[];
    payments: AdminPayment[];
  };
}

export interface AdminRegistrationAuditLog {
  id: string;
  action: string;
  entityType: string;
  entityId: string | null;
  summary: string | null;
  metadataJson: Record<string, unknown> | null;
  adminName: string;
  createdAt: string;
}

export interface AdminRegistrationTimelineItem {
  type: string;
  title: string;
  description: string;
  createdAt: string;
}

export interface AdminRegistrationFullDetail extends AdminRegistrationDetail {
  credential: {
    registrationNo: string;
    credentialCode: string;
    qrPayload: string;
    checkInProgress: AdminRegistration["checkInProgress"];
  };
  auditLogs: AdminRegistrationAuditLog[];
  timeline: AdminRegistrationTimelineItem[];
}

export interface AdminRegistrationAttendee {
  id: string;
  skuId: string;
  skuName: string;
  name: string;
  phone: string;
  company: string | null;
  title: string | null;
  formDataJson: Record<string, unknown> | null;
  checkInStatus: "NOT_REQUIRED" | "PENDING" | "CHECKED_IN" | "CANCELLED";
  checkedInAt: string | null;
  checkedInBy: string | null;
  adminRemark: string | null;
  createdAt: string;
}

export interface AdminAuditLog {
  id: string;
  adminId: string | null;
  adminName: string;
  action: "CREATE" | "UPDATE" | "DELETE" | "LOGIN" | "SYSTEM" | string;
  targetType: string;
  targetId: string | null;
  summary: string | null;
  metadataJson: Record<string, unknown> | null;
  ip: string | null;
  userAgent: string | null;
  createdAt: string;
}

export interface Coupon {
  id: string;
  code: string;
  name: string;
  type: "AMOUNT" | "PERCENT";
  scope: "CONFERENCE" | "MALL" | "BOTH";
  discountAmountCent: number | null;
  discountPercent: number | null;
  maxDiscountCent: number | null;
  minAmountCent: number | null;
  minQuantity: number | null;
  totalLimit: number | null;
  perUserLimit: number | null;
  enabled: boolean;
  startAt: string | null;
  endAt: string | null;
  stackableWithPromotion: boolean;
  conferenceId: string | null;
  allowedSkuIds: string[];
  redemptionCount: number;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface PromotionRule {
  id: string;
  name: string;
  type: "FULL_REDUCTION";
  conferenceId: string | null;
  conferenceTitle: string | null;
  allowedSkuIds: string[];
  minAmountCent: number | null;
  minQuantity: number | null;
  discountAmountCent: number;
  enabled: boolean;
  startAt: string | null;
  endAt: string | null;
  stackableWithCoupon: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CouponCampaign {
  id: string;
  conferenceId: string | null;
  conferenceTitle?: string | null;
  name: string;
  claimCode: string;
  qrScene: string;
  enabled: boolean;
  totalLimit: number | null;
  claimedCount: number;
  startAt: string | null;
  endAt: string | null;
  coupons: Array<{ id: string; code: string; name: string }>;
  createdAt: string;
  updatedAt: string;
}

export interface CouponCampaignQr {
  id: string;
  claimCode: string;
  qrScene: string;
  path: string;
  qrPayload: string;
}

export type NotificationChannelType = "MOCK" | "WECHAT_SUBSCRIBE" | "SMS";
export type NotificationTemplateStatus = "DRAFT" | "ACTIVE" | "DISABLED";
export type NotificationTaskStatus = "DRAFT" | "PENDING" | "SENDING" | "SENT" | "PARTIAL_FAILED" | "FAILED" | "CANCELLED" | "SKIPPED";
export type NotificationLogStatus = "PENDING" | "SUCCESS" | "FAILED" | "SKIPPED";

export interface NotificationTemplate {
  id: string;
  code: string;
  name: string;
  channel: NotificationChannelType;
  status: NotificationTemplateStatus;
  title: string | null;
  templateKey: string | null;
  contentJson: Record<string, unknown>;
  remark: string | null;
  createdById: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface NotificationTask {
  id: string;
  name: string;
  templateId: string;
  channel: NotificationChannelType;
  targetType: string;
  payloadJson: Record<string, unknown> | null;
  status: NotificationTaskStatus;
  scheduledAt: string | null;
  sentAt: string | null;
  createdById: string | null;
  createdAt: string;
  updatedAt: string;
  template?: {
    id: string;
    code: string;
    name: string;
    title: string | null;
  };
  logCount: number;
  providerStatus?: {
    centerEnabled: boolean;
    enabled: boolean;
    providerSource: string;
    provider?: string;
    canSend: boolean;
    unavailableReason?: string;
    statusText: string;
  };
}

export interface NotificationLog {
  id: string;
  taskId: string | null;
  templateId: string | null;
  userId: string | null;
  channel: NotificationChannelType;
  recipient: string | null;
  status: NotificationLogStatus;
  providerMessageId: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  payloadJson: Record<string, unknown> | null;
  sentAt: string | null;
  createdAt: string;
  updatedAt: string;
  task?: {
    id: string;
    name: string;
  } | null;
  template?: {
    id: string;
    code: string;
    name: string;
  } | null;
  user?: {
    id: string;
    openid: string | null;
    wechatNickname: string | null;
    nickname: string | null;
  } | null;
}

export interface NotificationChannelConfig {
  channel: NotificationChannelType;
  enabled: boolean;
  centerEnabled?: boolean;
  envKey: string;
  provider?: string;
  providerSource?: string;
  signature?: string;
  templateKey?: string | null;
  smsTemplate?: string | null;
  rateLimitPerMinute?: number;
  retryMaxAttempts?: number;
  retryIntervalSeconds?: number;
  canSend?: boolean;
  unavailableReason?: string;
  statusText: string;
  secretVisible: false;
  secret?: {
    apiKey?: { configured: boolean; masked: string };
    apiSecret?: { configured: boolean; masked: string };
  };
  envGuide?: Array<{ name: string; location: string; restartRequired: boolean }>;
  templates: Array<{
    id: string;
    code: string;
    name: string;
    status: NotificationTemplateStatus;
    templateKey: string | null;
    hasTemplateKey: boolean;
    updatedAt: string;
  }>;
}

export interface DashboardOverview {
  cards: {
    todayRevenueCent: number;
    totalRevenueCent: number;
    todayOrders: number;
    createdOrders?: number;
    successfulPayments?: number;
    paidOrders: number;
    pendingOrders: number;
    todayRegistrations: number;
    totalRegistrations: number;
    abnormalOrders?: number;
    refundAmountCent?: number;
    invoiceApplicationCount?: number;
    checkedInCount: number;
    pendingCheckInCount: number;
    couponUsedCount: number;
    discountAmountCent: number;
    paymentSuccessRate: number | null;
    registrationConversionRate: number | null;
  };
  hotConferences: Array<{
    id: string;
    title: string;
    orderCount: number;
    registrationCount: number;
  }>;
  hotSkus: Array<{
    id: string;
    name: string;
    conferenceTitle: string;
    stock: number;
    soldCount: number;
    remainingStock: number;
  }>;
  inventoryAlerts: Array<{
    id: string;
    name: string;
    conferenceTitle: string;
    remainingStock: number;
  }>;
  recentOrders: Array<{
    orderNo: string;
    attendeeName: string | null;
    payableAmountCent: number;
    paidAmountCent: number | null;
    status: string;
    createdAt: string;
    conferenceTitle: string;
  }>;
  recentRegistrations: Array<{
    registrationNo: string;
    attendeeName: string;
    phone: string;
    paidAmountCent: number;
    createdAt: string;
    conferenceTitle: string;
  }>;
}

export interface DashboardConversion {
  steps: Array<{
    key: string;
    label: string;
    count: number;
  }>;
}

export interface DashboardTrend {
  items: Array<{
    date: string;
    total: number;
    success: number;
    failed: number;
  }>;
}

export interface DashboardTicketSales {
  items: Array<{
    id: string;
    name: string;
    conferenceTitle: string;
    stock: number;
    soldCount: number;
    revenueCent: number;
    remainingStock: number;
  }>;
}

export interface Permission {
  id: string;
  code: string;
  name: string;
  description: string | null;
  group: string;
}

export interface Role {
  id: string;
  code: string;
  name: string;
  description: string | null;
  system: boolean;
  enabled: boolean;
  permissions: Permission[];
  createdAt: string;
  updatedAt: string;
}

export interface InvitationGrantOption {
  id: string;
  title: string;
  conferenceId: string | null;
}

export interface ExternalBoardOption {
  id: string;
  title: string;
}

export interface AdminAccount {
  id: string;
  username: string;
  displayName: string | null;
  enabled: boolean;
  conferenceScopeMode?: "ALL" | "ASSIGNED";
  conferenceIds?: string[];
  conferenceGrants?: Array<{ conferenceId: string; conference: { title: string } }>;
  externalBoardIds?: string[];
  externalBoards?: ExternalBoardOption[];
  invitationCampaignIds?: string[];
  invitationCampaigns?: InvitationGrantOption[];
  roles: Array<{
    id: string;
    code: string;
    name: string;
  }>;
  createdAt: string;
  updatedAt: string;
}

export interface MaterialCategory {
  id: string;
  name: string;
  code: string;
  description: string | null;
  sortOrder: number;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface MaterialAsset {
  id: string;
  categoryId: string | null;
  name: string;
  usage: string;
  fileType: string;
  url: string;
  sizeBytes: number | null;
  width: number | null;
  height: number | null;
  enabled: boolean;
  remark: string | null;
  createdBy: string | null;
  updatedBy: string | null;
  createdAt: string;
  updatedAt: string;
  category: {
    id: string;
    name: string;
    code: string;
  } | null;
  uploadCheck?: {
    url: string;
    localPath?: string | null;
    localExists?: boolean;
    staticUrl?: string | null;
    publicStatus?: number | null;
    publicReachable?: boolean | null;
    publicMime?: string | null;
    checkedAt?: string | null;
    accessHint: string;
  };
}

export type CmsComponentSupportStatus = "supported" | "basic" | "unsupported" | "planned";

export interface CmsComponent {
  id: string;
  type: string;
  enabled: boolean;
  sortOrder: number;
  config: Record<string, unknown>;
}

export interface ComponentPreset {
  id: string;
  type: string;
  name: string;
  group: string;
  description: string | null;
  schemaJson: Record<string, unknown>;
  defaultConfigJson: Record<string, unknown>;
  enabled: boolean;
  system: boolean;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface PageVersionSummary {
  id: string;
  versionNo: number;
  status: "DRAFT" | "PUBLISHED" | "ARCHIVED" | string;
  title: string;
  componentCount?: number;
  nodeCount: number;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PageTemplate {
  id: string;
  pageKey: string;
  title: string;
  description: string | null;
  pageType: string;
  bindingType: string | null;
  conferenceId: string | null;
  productId: string | null;
  enabled: boolean;
  sortOrder: number;
  publishedVersionId: string | null;
  versions: PageVersionSummary[];
  createdAt: string;
  updatedAt: string;
}

export interface PageVersion {
  id: string;
  templateId: string;
  versionNo: number;
  status: "DRAFT" | "PUBLISHED" | "ARCHIVED" | string;
  title: string;
  components?: CmsComponent[];
  dsl?: {
    schemaVersion: "p9";
    page: string;
    dsl: {
      nodes: DslEditorNode[];
    };
    meta?: Record<string, unknown>;
  };
  themeJson: Record<string, unknown> | null;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
  template: {
    id: string;
    pageKey: string;
    title: string;
  };
  publishCheck?: CmsPublishCheckReport;
}

export interface CmsPublishCheckItem {
  id: string;
  type: string;
  index: number;
  enabled: boolean;
  label: string;
  status: CmsComponentSupportStatus;
  description: string;
  replacement?: string;
}

export interface CmsPublishCheckReport {
  supportedCount: number;
  basicCount: number;
  blockingCount: number;
  basicComponents: CmsPublishCheckItem[];
  blockingComponents: CmsPublishCheckItem[];
  suggestions: string[];
}

export interface PageLibraryTemplate {
  id: string;
  pageKey: string;
  title: string;
  description: string | null;
  category: string;
  summary: string;
  system: boolean;
  version: {
    id: string;
    versionNo: number;
    status: "DRAFT" | "PUBLISHED" | "ARCHIVED" | string;
    title: string;
    components?: CmsComponent[];
    dsl?: {
      schemaVersion: "p9";
      page: string;
      dsl: {
        nodes: DslEditorNode[];
      };
      meta?: Record<string, unknown>;
    };
    themeJson: Record<string, unknown> | null;
    publishedAt: string | null;
    createdAt: string;
    updatedAt: string;
  } | null;
  createdAt: string;
  updatedAt: string;
}

export interface DslEditorNode {
  id: string;
  type: string;
  enabled?: boolean;
  sortOrder?: number;
  props?: Record<string, unknown>;
  style?: Record<string, unknown>;
  action?: Record<string, unknown>;
  children?: DslEditorNode[];
  meta?: Record<string, unknown>;
}

export interface ThemeConfig {
  visualPreset?: string;
  primaryColor: string;
  secondaryColor: string;
  accentColor: string;
  backgroundColor: string;
  cardBackground: string;
  radius: number;
  buttonStyle: string;
  shadow: string;
  titleFontSize: number;
  bannerStyle: string;
  adminBrandTitle?: string;
  adminBrandSubtitle?: string;
  adminBrandLogoUrl?: string;
  browserTitle?: string;
  browserIconUrl?: string;
  backgroundMode?: string;
  backgroundGradientFrom?: string;
  backgroundGradientTo?: string;
  backgroundImageUrl?: string;
  backgroundVideoUrl?: string;
  backgroundVideoPosterUrl?: string;
  backgroundVideoOverlayMode?: string;
  backgroundVideoOverlayOpacity?: number;
  backgroundDynamicDensity?: number;
  backgroundDynamicSpeed?: number;
  backgroundDynamicPattern?: string;
  backgroundGradientAngle?: number;
  backgroundBottomFilter?: boolean;
  backgroundApplyTo?: string;
  splashEnabled?: boolean;
  splashVideoUrl?: string;
  splashPosterUrl?: string;
  splashCountdownSeconds?: number;
  splashAllowSkip?: boolean;
  splashSkipText?: string;
  splashFrequency?: string;
  splashShowBottomText?: boolean;
  splashBottomText?: string;
  splashBottomTextStyle?: string;
  themeApplyMode?: string;
  themeApplyPageKeys?: string[];
  [key: string]: string | number | boolean | string[] | null | undefined;
}

export interface ActiveTheme {
  scope: string;
  themePresetId: string | null;
  config: ThemeConfig;
  publishedAt: string | null;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface ThemePreset {
  id: string;
  code: string;
  name: string;
  description: string | null;
  configJson: ThemeConfig;
  system: boolean;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface TabBarItem {
  id?: string;
  title: string;
  iconUrl: string | null;
  selectedIconUrl: string | null;
  pageKey: string;
  path: string;
  visible: boolean;
  sortOrder: number;
  requireLogin: boolean;
  badgeText: string | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface TabBarConfig {
  enabled: boolean;
  items: TabBarItem[];
  createdAt: string | null;
  updatedAt: string | null;
}

export interface AdminAppUser {
  realName?: string | null;
  id: string;
  openid: string | null;
  nickname: string | null;
  wechatNickname: string | null;
  wechatAvatarUrl: string | null;
  phone: string | null;
  createdAt: string;
  lastActiveAt: string | null;
  memberships?: Array<{
    id: string;
    status: string;
    effectiveStatus?: string;
    startsAt: string;
    endsAt: string | null;
    level: { id: string; code: string; name: string };
  }>;
}

export interface CheckinStaffAssignment {
  id: string;
  userId: string;
  conferenceId: string | null;
  enabled: boolean;
  permissions: string[];
  remark: string | null;
  disabledAt: string | null;
  createdAt: string;
  updatedAt: string;
  scopeText: string;
  user: Pick<AdminAppUser, "id" | "openid" | "nickname" | "wechatNickname" | "wechatAvatarUrl" | "phone">;
  conference: Pick<Conference, "id" | "title"> | null;
}

export interface MemberLevelBase {
  id: string;
  code: string;
  name: string;
  enabled: boolean;
  pricingEnabled: boolean;
  defaultDays: number | null;
  rank: number;
}

export interface MemberLevel {
  id: string;
  code: string;
  name: string;
  description: string | null;
  rank: number;
  priceCent: number;
  discountPercent: number | null;
  defaultDays: number | null;
  pricingEnabled: boolean;
  enabled: boolean;
  benefitsJson: Record<string, unknown> | null;
  benefitCount?: number;
  memberCount?: number;
  priceRuleCount?: number;
  benefits?: MemberBenefit[];
  createdAt: string;
  updatedAt: string;
}

export interface MemberBenefit {
  id: string;
  levelId: string;
  title: string;
  description: string | null;
  type: string;
  iconUrl: string | null;
  autoGrant: boolean;
  visible: boolean;
  grantRule: string | null;
  configJson?: Record<string, unknown> | null;
  enabled: boolean;
  sortOrder: number;
  grantCount?: number;
  level?: MemberLevelBase;
  createdAt?: string;
  updatedAt?: string;
}

export interface MemberBenefitGrant {
  id: string;
  userId: string;
  membershipId: string | null;
  benefitId: string;
  status: string;
  source: string;
  grantedAt: string;
  usedAt: string | null;
  expiredAt: string | null;
  remark: string | null;
  user: AdminAppUser;
  benefit: MemberBenefit & { level?: MemberLevelBase };
  membership: {
    id: string;
    status: string;
    effectiveStatus?: string;
    startsAt: string;
    endsAt: string | null;
    level: MemberLevelBase;
  } | null;
}

export interface UserMembership {
  id: string;
  userId: string;
  levelId: string;
  status: string;
  effectiveStatus?: string;
  startsAt: string;
  endsAt: string | null;
  source: string | null;
  remark: string | null;
  renewedAt?: string | null;
  disabledAt?: string | null;
  disabledReason?: string | null;
  user: AdminAppUser;
  level: MemberLevelBase;
  benefitGrants?: MemberBenefitGrant[];
  createdAt: string;
  updatedAt: string;
}

export interface MembershipPriceRule {
  id: string;
  levelId: string;
  conferenceId: string | null;
  skuId: string | null;
  discountType: "FIXED_PRICE" | "DISCOUNT" | "REDUCE";
  discountPercent: number | null;
  discountCent: number | null;
  fixedPriceCent: number | null;
  enabled: boolean;
  disabledAt?: string | null;
  deletedAt?: string | null;
  startAt: string | null;
  endAt: string | null;
  level: MemberLevelBase;
  priorityText?: string;
  createdAt: string;
  updatedAt: string;
}

export interface FinanceOverview {
  cards: {
    totalRevenueCent: number;
    paidAmountCent: number;
    registrationPaidAmountCent?: number;
    mallPaidAmountCent?: number;
    mockPaymentAmountCent?: number;
    discountAmountCent: number;
    refundAmountCent: number;
    netRevenueCent: number;
    paidOrders: number;
    pendingOrders: number;
    registrationCount: number;
    mallPaidOrders?: number;
  };
  conferences: Array<{
    id: string;
    title: string;
    revenueCent: number;
    discountAmountCent: number;
    paidOrderCount: number;
    registrationCount: number;
  }>;
}

export interface FinancePayment {
  id: string;
  sourceType: "REGISTRATION" | "MALL";
  sourceLabel?: string;
  provider: string;
  status: string;
  outTradeNo: string;
  transactionId: string | null;
  amountCent: number;
  includedInRevenue?: boolean;
  paidAt: string | null;
  createdAt: string;
  orderNo: string;
  orderStatus: string;
  businessTitle: string;
  conferenceTitle: string | null;
  userName: string | null;
  userPhone: string | null;
  refundStatus: string | null;
  reconciliationStatus: string;
  reconciliationType: string | null;
}

export interface FinanceBatch {
  id: string;
  batchNo: string;
  status: string;
  source: string;
  differenceCount: number;
  startedAt: string | null;
  finishedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface FinanceRefund {
  id: string;
  sourceType: "REGISTRATION" | "MALL";
  refundNo: string;
  outRefundNo?: string | null;
  orderNo: string | null;
  provider: string | null;
  providerRefundId: string | null;
  amountCent: number;
  status: string;
  reason: string | null;
  rejectReason: string | null;
  failedReason: string | null;
  requestedAt: string;
  approvedAt: string | null;
  processedAt: string | null;
  createdAt: string;
  updatedAt: string;
  businessTitle?: string | null;
  userName?: string | null;
  userPhone?: string | null;
  afterSaleStatus?: string | null;
  maxRefundableAmountCent?: number | null;
  refundNotice?: string | null;
}

export interface FinanceRefundConfig {
  registration: FinanceRefundRuntimeConfig;
  mall: FinanceRefundRuntimeConfig & { autoRestoreStock?: boolean };
  offlineMarkEnabled: boolean;
  steps: string[];
  requiredEnv: Array<{
    key: string;
    configured: boolean;
    restartRequired: boolean;
  }>;
}

export interface FinanceRefundRuntimeConfig {
  enabled: boolean;
  requiresApproval: boolean;
  mockEnabled: boolean;
  wechatRefundEnabled: boolean;
  callbackUrl: string;
  autoRestoreQuota?: boolean;
  deadlineText: string;
  description: string;
}

export interface FinanceInvoice {
  id: string;
  invoiceNo: string;
  sourceType: "REGISTRATION" | "MALL";
  orderNo: string;
  title: string;
  taxNo: string | null;
  invoiceType: string;
  amountCent: number;
  email: string | null;
  phone: string | null;
  address?: string | null;
  bankName?: string | null;
  bankAccount?: string | null;
  status: string;
  rejectReason: string | null;
  issuedInvoiceNo: string | null;
  invoiceLink: string | null;
  remark: string | null;
  issuedAt: string | null;
  createdAt: string;
  updatedAt: string;
  businessTitle?: string | null;
  userName?: string | null;
  userPhone?: string | null;
}

export interface WechatBill {
  id: string;
  billDate: string;
  billType: string;
  status: string;
  downloadUrl: string | null;
  storagePath: string | null;
  summaryJson: Record<string, unknown> | null;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
  rowCount?: number;
  skippedReason?: string;
}

export interface ReconciliationResult {
  id: string;
  billId: string | null;
  billDate?: string | null;
  billType?: string | null;
  orderNo: string | null;
  outTradeNo: string | null;
  transactionId: string | null;
  localAmountCent: number | null;
  remoteAmountCent: number | null;
  type: string;
  status: string;
  detailJson: Record<string, unknown> | null;
  createdAt: string;
  updatedAt: string;
}

export interface ProductCategory {
  id: string;
  name: string;
  code: string;
  description: string | null;
  enabled: boolean;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface ProductSku {
  id: string;
  productId: string;
  name: string;
  priceCent: number;
  stock: number;
  lockedStock: number;
  soldCount: number;
  availableStock: number;
  status: string;
  specsJson: Record<string, unknown> | null;
  productTitle?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ProductImage {
  id: string;
  productId: string;
  url: string;
  materialId: string | null;
  alt: string | null;
  sortOrder: number;
  createdAt: string;
}

export interface Product {
  id: string;
  categoryId: string | null;
  title: string;
  subtitle: string | null;
  productType: "PHYSICAL" | "VIRTUAL" | "SERVICE" | string;
  descriptionJson: Record<string, unknown> | null;
  coverImageUrl: string | null;
  coverMaterialId: string | null;
  status: string;
  sortOrder: number;
  category: ProductCategory | null;
  skus: ProductSku[];
  images: ProductImage[];
  detailImageUrls: string[];
  detailImages?: Array<{ id?: string; url: string; materialId: string | null; alt: string | null; sortOrder?: number }>;
  createdAt: string;
  updatedAt: string;
}

export interface MallOrderItem {
  id: string;
  orderId: string;
  skuId: string;
  productTitle: string;
  skuName: string;
  productType: "PHYSICAL" | "VIRTUAL" | "SERVICE" | string;
  unitPriceCent: number;
  quantity: number;
  totalAmountCent: number;
  createdAt: string;
}

export interface MallShipment {
  id: string;
  orderId: string;
  orderNo?: string;
  receiverName?: string | null;
  receiverPhone?: string | null;
  company: string | null;
  trackingNo: string | null;
  pickupCode: string | null;
  remark: string | null;
  status: string;
  shippedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface MallAfterSale {
  id: string;
  orderId: string;
  orderNo?: string;
  receiverName?: string | null;
  receiverPhone?: string | null;
  type: string;
  status: string;
  reason: string | null;
  note: string | null;
  attachmentsJson?: string[] | null;
  handledAt: string | null;
  createdAt: string;
  updatedAt: string;
  refunds?: MallRefund[];
  latestRefund?: MallRefund | null;
  refundNotice?: string | null;
}

export interface MallPayment {
  id: string;
  mallOrderId: string;
  provider: "MOCK" | "WECHAT";
  status: "PENDING" | "SUCCESS" | "FAILED" | "CLOSED";
  outTradeNo: string;
  transactionId: string | null;
  amountCent: number;
  notifyRawId: string | null;
  paidAt: string | null;
  failedReason: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface MallRefund {
  id: string;
  refundNo: string;
  outRefundNo: string;
  mallOrderId: string;
  afterSaleId: string | null;
  provider: "MOCK" | "WECHAT" | null;
  providerRefundId: string | null;
  amountCent: number;
  status: "REQUESTED" | "APPROVED" | "PROCESSING" | "SUCCESS" | "FAILED" | "REJECTED";
  reason: string | null;
  rejectReason: string | null;
  failedReason: string | null;
  requestedAt: string;
  approvedAt: string | null;
  processedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface MallOrder {
  id: string;
  orderNo: string;
  userId: string | null;
  originAmountCent: number;
  discountAmountCent: number;
  payableAmountCent: number;
  paidAmountCent: number | null;
  status: string;
  receiverName: string | null;
  receiverPhone: string | null;
  receiverAddress: string | null;
  fulfillmentType: "SHIPMENT" | "VIRTUAL" | "MIXED" | string;
  remark: string | null;
  paidAt: string | null;
  user?: AdminWechatUser | null;
  items: MallOrderItem[];
  shipments: MallShipment[];
  afterSales: MallAfterSale[];
  payments?: MallPayment[];
  refunds?: MallRefund[];
  latestPayment?: MallPayment | null;
  latestRefund?: MallRefund | null;
  productTypes?: string[];
  paymentMode?: string;
  paymentConfigSource?: string;
  paymentEnabled?: boolean;
  paymentUnavailableReason?: string | null;
  paymentNotice?: string;
  createdAt: string;
  updatedAt: string;
}

export interface MallInventoryLog {
  id: string;
  skuId: string;
  orderId: string | null;
  action: string;
  quantity: number;
  beforeLockedStock: number;
  afterLockedStock: number;
  beforeSoldCount: number;
  afterSoldCount: number;
  remark: string | null;
  skuName: string;
  productTitle: string;
  orderNo: string | null;
  createdAt: string;
}

export type GuestScheduleType = "WORKSHOP" | "DINNER" | "SPEECH" | "REHEARSAL" | "RECEPTION" | "OTHER";
export type GuestScheduleState = "DRAFT" | "CHANGED" | "PUBLISHED" | "ARCHIVED";

export interface GuestScheduleAttendeeOption {
  id: string;
  name: string;
  phone: string;
  company: string | null;
  title: string | null;
  sku: { id: string; name: string };
  registrationId: string;
  registrationNo: string;
  canReceiveMiniProgramMessage: boolean;
}

export interface GuestScheduleAssignment {
  id: string;
  conferenceId: string;
  attendeeId: string;
  connectionId: string | null;
  type: GuestScheduleType;
  typeLabel: string;
  name: string;
  startsAt: string;
  endsAt: string | null;
  location: string | null;
  role: string | null;
  tableNo: string | null;
  isTableLeader: boolean;
  shareTopic: string | null;
  notes: string | null;
  source: "ADMIN" | "WECOM_SMART_SHEET";
  remoteRecordId: string | null;
  remoteUpdatedAt: string | null;
  hasUnpublishedChanges: boolean;
  publishedAt: string | null;
  lastNotifiedAt: string | null;
  state: GuestScheduleState;
  createdAt: string;
  updatedAt: string;
  conference: { id: string; title: string };
  attendee: GuestScheduleAttendeeOption & {
    registration: { id: string; registrationNo: string; userId: string | null; status: string };
  };
  connection: { id: string; docUrl: string | null; assignmentSheetId: string | null; lastSyncAt: string | null } | null;
  publishedBy: { id: string; displayName: string | null; username: string } | null;
}

export interface GuestScheduleList {
  items: GuestScheduleAssignment[];
  total: number;
  page: number;
  pageSize: number;
  summary: { total: number; draft: number; changed: number; published: number };
}

export interface GuestScheduleSmartSheetConnection {
  id: string;
  conferenceId: string;
  integrationId: string | null;
  transport: GuestScheduleSmartSheetTransport;
  docId: string | null;
  docUrl: string | null;
  guestSheetId: string | null;
  assignmentSheetId: string | null;
  mode: GuestScheduleSmartSheetMode;
  sheetId: string | null;
  guestFieldMapping: Record<string, string>;
  assignmentFieldMapping: Record<string, string>;
  wideSheetConfig: GuestScheduleWideSheetConfig | null;
  enabled: boolean;
  syncIntervalSeconds: number;
  syncing: boolean;
  lastGuestPushedAt: string | null;
  lastAssignmentPulledAt: string | null;
  lastAutomationReceivedAt: string | null;
  lastSyncAt: string | null;
  lastSyncStatus: string;
  lastError: string | null;
  webhookConfigured: boolean;
  webhookUrlMasked: string;
  webhookSample: string;
  automationCallbackUrl: string | null;
  smartBotId: string | null;
  smartBotSecretConfigured: boolean;
  smartBotSecretMasked: string;
  integration: { id: string; name: string; enabled: boolean; verified: boolean; configured: boolean } | null;
}

export interface GuestScheduleSmartSheetConfig {
  connection: GuestScheduleSmartSheetConnection | null;
  integrations: Array<{ id: string; name: string; enabled: boolean; verified: boolean; configured: boolean }>;
  defaults: {
    transport: GuestScheduleSmartSheetTransport;
    guestFieldMapping: Record<string, string>;
    assignmentFieldMapping: Record<string, string>;
    wideSheetConfig: GuestScheduleWideSheetConfig;
    syncIntervalSeconds: number;
  };
  requiredAssignmentFields: string[];
}

export type GuestScheduleSmartSheetMode = "EXISTING_WIDE_SHEET" | "SEPARATE_SHEETS";
export type GuestScheduleSmartSheetTransport = "SMART_BOT_API" | "API" | "WEBHOOK_AUTOMATION";

export interface GuestScheduleWideSheetConfig {
  mode: "EXISTING_WIDE_SHEET";
  identity: {
    attendeeIdField: string;
    phoneField: string;
    nameField: string;
    companyField: string;
  };
  writeRegistrationFields: boolean;
  registration: {
    registrationNoField: string;
    conferenceTitleField: string;
    titleField: string;
    skuNameField: string;
    registrationStatusField: string;
    syncedAtField: string;
  };
  statusWriteback: {
    enabled: boolean;
    fields: Record<"checkInStatus" | "checkedInAt" | "registrationStatus" | "orderNo" | "paymentStatus" | "paidAt" | "refundStatus", string>;
  };
  schedules: Array<{
    id: string;
    type: GuestScheduleType;
    label: string;
    enabled: boolean;
    triggerField: string;
    activityNameField: string;
    activityNameFallback: string;
    startsAtField: string;
    endsAtField: string;
    locationField: string;
    roleField: string;
    tableNoField: string;
    isTableLeaderField: string;
    shareTopicField: string;
    notesField: string;
  }>;
}

export interface GuestScheduleSmartSheetDiscovery {
  docId: string;
  docUrl: string;
  viewId: string | null;
  selectedSheetId: string;
  transport: GuestScheduleSmartSheetTransport;
  sheets: Array<{ id: string; title: string; type: string; fieldCount: number; recordCount: number }>;
  fields: Array<{ id: string; title: string; type: string }>;
  suggestedWideSheetConfig: GuestScheduleWideSheetConfig;
}

export interface GuestScheduleSmartSheetCheck {
  ready: boolean;
  transport?: GuestScheduleSmartSheetTransport;
  mode?: GuestScheduleSmartSheetMode;
  message: string;
  issues?: string[];
  warnings?: string[];
  sheet?: { fieldCount: number; missingFields: string[] };
  guestSheet: { fieldCount: number; missingFields: string[] };
  assignmentSheet: { fieldCount: number; missingRequiredFields: string[]; missingRecommendedFields: string[] };
}

export interface GuestScheduleSmartSheetWebhookInspection {
  fields: Array<{ id: string; title: string; type: string }>;
  webhookSample: string;
  suggestedWideSheetConfig: GuestScheduleWideSheetConfig;
}

export interface GuestScheduleSyncRun {
  id: string;
  trigger: string;
  status: "RUNNING" | "SUCCESS" | "PARTIAL_FAILED" | "FAILED";
  guestReadCount: number;
  guestCreatedCount: number;
  guestUpdatedCount: number;
  assignmentReadCount: number;
  assignmentCreatedCount: number;
  assignmentUpdatedCount: number;
  skippedCount: number;
  errorCount: number;
  errorMessage: string | null;
  statusWriteback?: {
    enabled: boolean;
    readCount: number;
    updatedCount: number;
    unchangedCount: number;
    skippedCount: number;
    errorCount: number;
    errors: string[];
    issues: Array<{ attendeeId: string; registrationNo: string; reason: string }>;
  } | null;
  startedAt: string;
  finishedAt: string | null;
}
