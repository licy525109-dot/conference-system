import { apiRequest, toQuery } from "../../services/api";
import { useAdminSession } from "../../stores/admin-session";
import { ElMessage } from "element-plus";
import { ref } from "vue";

export interface ServiceGroup {
  id: string;
  chatId: string | null;
  name: string;
  ownerUserId: string | null;
  ownerName: string | null;
  conferenceId: string | null;
  status: string;
  enabled: boolean;
  guestRoles: string[];
  guestName: string | null;
  guestAttendeeId: string | null;
  guestForum: string | null;
  updatedAt: string;
}

export interface Attendee {
  id: string;
  name: string;
  registrationNo: string;
  canReceive: boolean;
  roles: string[];
}

export interface Content {
  name: string;
  text: string;
  roles: string[];
  forum: string;
  requireReceipt: boolean;
  linkUrl: string;
  linkTitle: string;
}

export interface ServiceTask {
  id: string;
  name: string;
  status: string;
  scheduledAt: string | null;
  createdAt: string;
  errorMessage: string | null;
  total: number;
  sent: number;
  failed: number;
  confirmed: number;
  help: number;
  requireReceipt: boolean;
  content: Content;
}

export interface Workspace {
  groups: ServiceGroup[];
  attendees: Attendee[];
  templates: (Content & { id: string })[];
  tasks: ServiceTask[];
  canViewAttendees: boolean;
}

export interface Target {
  groupId: string;
  groupName: string;
  ownerUserId: string;
  guestName: string;
  text: string;
}

export interface Preview {
  targets: Target[];
  batchCount: number;
  ownerCount: number;
  previewKey: string;
}

export interface Delivery extends Target {
  status: string;
  errorReason: string | null;
  response: "ACK" | "ATTEND" | "HELP" | null;
  respondedAt: string | null;
}

const base = "/admin/wecom/guest-service";
export const loadWorkspace = (conferenceId: string) => apiRequest<Workspace>(base + toQuery({ conferenceId }));
export const loadDeliveries = (id: string) => apiRequest<{ items: Delivery[] }>(base + "/tasks/" + encodeURIComponent(id));
export const removeTemplate = (id: string) => apiRequest(base + "/templates/" + encodeURIComponent(id), { method: "DELETE" });

export function post<T = unknown>(path: string, input?: object) {
  return apiRequest<T>(base + path, { method: "POST", body: JSON.stringify(input) });
}

export function useAction() {
  const pending = ref(false);
  async function run(action: () => Promise<void>) {
    if (pending.value) return;
    pending.value = true;
    try {
      await action();
    } catch (error) {
      if (error !== "cancel" && error !== "close") {
        ElMessage.error(error instanceof Error ? error.message : "操作失败，请稍后重试");
      }
    } finally {
      pending.value = false;
    }
  }
  const { hasPermission } = useAdminSession();
  return { pending, run, canEdit: hasPermission("wecom:write"), canSend: hasPermission("wecom:send") };
}

export function isReady(group: ServiceGroup, conferenceId: string) {
  return group.conferenceId === conferenceId && group.guestRoles.length > 0 &&
    group.enabled && group.status === "ACTIVE" && !!group.guestName && !!group.chatId && !!group.ownerUserId;
}

export function localTime(value: string | null) {
  return value ? new Date(value).toLocaleString("zh-CN", { hour12: false, dateStyle: "short", timeStyle: "short" }) : "—";
}
