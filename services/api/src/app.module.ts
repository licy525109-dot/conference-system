import { Module } from "@nestjs/common";
import { AdminModule } from "./admin/admin.module";
import { AuthModule } from "./auth/auth.module";
import { CartModule } from "./cart/cart.module";
import { CheckinModule } from "./checkin/checkin.module";
import { CmsModule } from "./cms/cms.module";
import { ConferencesModule } from "./conferences/conferences.module";
import { GuestLookupModule } from "./guest-lookup/guest-lookup.module";
import { GuestScheduleModule } from "./guest-schedule/guest-schedule.module";
import { HealthController } from "./health.controller";
import { LiveBoardModule } from "./live-board/live-board.module";
import { MallModule } from "./mall/mall.module";
import { MemberModule } from "./member/member.module";
import { OrderLifecycleModule } from "./order-lifecycle/order-lifecycle.module";
import { PaymentsModule } from "./payments/payments.module";
import { PaymentMerchantsModule } from "./payments/payment-merchants.module";
import { PlatformModule } from "./platform/platform.module";
import { PrismaModule } from "./prisma.module";
import { RegistrationModule } from "./registration/registration.module";
import { RegistrationsModule } from "./registrations/registrations.module";
import { WecomModule } from "./wecom/wecom.module";
import { InvitationsModule } from "./invitations/invitations.module";
import { CertificatesModule } from "./certificates/certificates.module";
import { JudgingModule } from "./judging/judging.module";
import { ExternalCheckinModule } from "./external-checkin/external-checkin.module";

@Module({
  imports: [PrismaModule, LiveBoardModule, JudgingModule, PaymentMerchantsModule, AdminModule, AuthModule, CartModule, CheckinModule, ExternalCheckinModule, CmsModule, ConferencesModule, GuestLookupModule, GuestScheduleModule, InvitationsModule, CertificatesModule, MallModule, MemberModule, OrderLifecycleModule, PaymentsModule, PlatformModule, RegistrationModule, RegistrationsModule, WecomModule],
  controllers: [HealthController]
})
export class AppModule {}
