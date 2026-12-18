import { Module } from "@nestjs/common";
import { AdminModule } from "../admin/admin.module";
import { AuthModule } from "../auth/auth.module";
import { WecomModule } from "../wecom/wecom.module";
import { AdminGuestScheduleController } from "./admin-guest-schedule.controller";
import { GuestReceiptService } from "./guest-receipt.service";
import { GuestScheduleSyncService } from "./guest-schedule-sync.service";
import { GuestScheduleAutomationController } from "./guest-schedule-automation.controller";
import { GuestScheduleController } from "./guest-schedule.controller";
import { GuestScheduleService } from "./guest-schedule.service";

@Module({
  imports: [AdminModule, AuthModule, WecomModule],
  controllers: [AdminGuestScheduleController, GuestScheduleController, GuestScheduleAutomationController],
  providers: [GuestScheduleService, GuestScheduleSyncService, GuestReceiptService]
})
export class GuestScheduleModule {}
