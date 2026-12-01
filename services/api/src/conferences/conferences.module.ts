import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { InvitationsModule } from "../invitations/invitations.module";
import { ConferenceRegistrationEntryController } from "./conference-registration-entry.controller";
import { ConferenceRegistrationEntryService } from "./conference-registration-entry.service";
import { ConferencesController } from "./conferences.controller";
import { ConferencesService } from "./conferences.service";

@Module({
  imports: [AuthModule, InvitationsModule],
  controllers: [ConferencesController, ConferenceRegistrationEntryController],
  providers: [ConferencesService, ConferenceRegistrationEntryService]
})
export class ConferencesModule {}
