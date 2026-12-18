import { Module } from "@nestjs/common";
import { AdminModule } from "../admin/admin.module";
import { WecomClientAdapter } from "./adapters/wecom-client.adapter";
import { WecomSmartBotAdapter } from "./adapters/wecom-smart-bot.adapter";
import { AdminWecomCallbackEventsController } from "./admin-wecom-callback-events.controller";
import { AdminWecomConfigController } from "./admin-wecom-config.controller";
import { AdminWecomCustomerGroupsController } from "./admin-wecom-customer-groups.controller";
import { AdminWecomGroupMessageController } from "./admin-wecom-group-message.controller";
import { AdminWecomWelcomeTemplateController } from "./admin-wecom-welcome-template.controller";
import { WecomCallbackController } from "./wecom-callback.controller";
import { WecomCallbackService } from "./services/wecom-callback.service";
import { WecomConfigService } from "./services/wecom-config.service";
import { WecomCustomerGroupService } from "./services/wecom-customer-group.service";
import { WecomGroupMessageService } from "./services/wecom-group-message.service";
import { WecomTokenService } from "./services/wecom-token.service";
import { WecomWelcomeTemplateService } from "./services/wecom-welcome-template.service";
import { AdminRegistrationAlertService } from "./services/admin-registration-alert.service";
import { AdminRegistrationAlertController } from "./admin-registration-alert.controller";
import { GuestServiceCenter } from "./services/guest-service-center";
import { GuestServiceWorker } from "./services/guest-service-worker";
import { AdminGuestServiceController } from "./admin-guest-service.controller";
import { AdminGuestAutomationController } from "./admin-guest-automation.controller";
import { GuestAutomationService } from "./services/guest-automation.service";

@Module({
  imports: [AdminModule],
  controllers: [
    AdminGuestAutomationController,
    AdminGuestServiceController,
    AdminRegistrationAlertController,
    AdminWecomConfigController,
    AdminWecomCustomerGroupsController,
    AdminWecomWelcomeTemplateController,
    AdminWecomGroupMessageController,
    AdminWecomCallbackEventsController,
    WecomCallbackController
  ],
  providers: [
    GuestAutomationService,
    GuestServiceCenter,
    GuestServiceWorker,
    AdminRegistrationAlertService,
    WecomClientAdapter,
    WecomSmartBotAdapter,
    WecomCallbackService,
    WecomConfigService,
    WecomCustomerGroupService,
    WecomGroupMessageService,
    WecomTokenService,
    WecomWelcomeTemplateService
  ],
  exports: [WecomClientAdapter, WecomSmartBotAdapter, WecomConfigService, WecomTokenService]
})
export class WecomModule {}
