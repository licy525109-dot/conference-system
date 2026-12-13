import { ForbiddenException, SetMetadata } from "@nestjs/common";
import { CurrentAdmin } from "./current-admin";

export const CONFERENCE_SCOPED_ACCESS = "conference-scoped-admin-access";
// Separate from SCOPED_ADMIN_PERMISSIONS, which also seeds the general conference operator.
export const SCOPED_LIVE_BOARD_PERMISSIONS = ["live-board:view", "live-board:direct", "live-board:time", "live-board:notes", "live-board:ppt"];
export const SCOPED_JUDGING_PERMISSIONS = ["judging:view","judging:config","judging:floor","judging:results","judging:adjust","judging:confirm","judging:export","judging:publish"];
export const SCOPED_CERTIFICATE_PERMISSIONS = ["certificate:view", "certificate:write", "certificate:import", "certificate:publish", "certificate:export"];
// Campaign membership is independent of registration-conference grants, including external events.
export const SCOPED_INVITATION_PERMISSIONS = ["invitation:view", "invitation:content", "invitation:publish", "invitation:write", "invitation:all"];
export const AllowConferenceScopedAdmin = () => SetMetadata(CONFERENCE_SCOPED_ACCESS, true);
export const SCOPED_ADMIN_PERMISSIONS = ["conference:view", "conference:write", "registration:view", "registration:write", "registration:export", "order:view", "checkin:view", "checkin:write"];

export function requireConferenceGrant(admin: CurrentAdmin, conferenceId: string) {
  if (admin.conferenceScopeMode !== "ALL" && !admin.conferenceIds?.includes(conferenceId)) {
    throw new ForbiddenException("无权访问该会议");
  }
}
