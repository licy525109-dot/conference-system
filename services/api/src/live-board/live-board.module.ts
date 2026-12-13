import { Module } from "@nestjs/common";
import { AdminModule } from "../admin/admin.module";
import { LiveBoardController } from "./live-board.controller";
import { LiveBoardService } from "./live-board.service";

@Module({
  imports: [AdminModule],
  controllers: [LiveBoardController],
  providers: [LiveBoardService]
})
export class LiveBoardModule {}
