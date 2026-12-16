import { Module } from "@nestjs/common";
import { AdminModule } from "../admin/admin.module";
import { GuestLookupService } from "./guest-lookup.service";
import { AdminGuestLookupController, PublicGuestLookupController } from "./guest-lookup.controller";

@Module({
  imports: [AdminModule],
  controllers: [AdminGuestLookupController, PublicGuestLookupController],
  providers: [GuestLookupService]
})
export class GuestLookupModule {}
