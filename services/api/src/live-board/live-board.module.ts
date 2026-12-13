import { Module } from "@nestjs/common";
import { AdminModule } from "../admin/admin.module";
import { LiveBoardController } from "./live-board.controller";
import { LiveBoardService } from "./live-board.service";

import { WpsAdminController, WpsSenderController } from "./wps-relay.controller";
import { WpsRelayService } from "./wps-relay.service";

@Module({
  imports: [AdminModule],
  controllers: [LiveBoardController, WpsAdminController, WpsSenderController],
  providers: [LiveBoardService, WpsRelayService]
})
export class LiveBoardModule {}
