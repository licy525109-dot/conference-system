import {
  baseJudgeRole,
  classroomRounds,
  defaultJudgingConfig,
  judgeRoles,
  judgingRoleLabel,
  judgingRoles,
  legacyExperienceLabel,
  periodNames,
  roleLabels,
  sessionPeriod,
  rehearsalUserId,
  type JudgingConfig,
  type JudgingRoom,
  type JudgingSession
} from "@conference/shared";
import { readExternalCheckinWorkbook } from "../../utils/external-checkin-sheet";
export type Section = "rooms" | "teachers" | "judges" | "sessions" | "merits";
export type Field = {
  key: string;
  label: string;
  legacy?: boolean;
  aliases?: string[];
  kind?: "num" | "optionalNum" | "room" | "teacher" | "role" | "stage" | "image" | "roundMode" | "period";
};
export const spec: Record<Section, { label: string; fields: Field[] }> = {
  rooms: {
    label: "教室",
    fields: [
      { key: "id", label: "教室编号" },
      { key: "name", label: "教室名称" },
      { key: "rounds", label: "课堂轮数", aliases: ["轮数", "轮次"], kind: "num" },
      { key: "allRoundsOpen", label: "评分开放方式", kind: "roundMode" },
      { key: "experience", label: "大众评审配额", aliases: [legacyExperienceLabel + "配额"], kind: "num" },
      { key: "observer", label: "观察席配额", kind: "num" }
    ]
  },
  teachers: {
    label: "选手",
    fields: [
      { key: "id", label: "教师编号" },
      { key: "name", label: "姓名" },
      { key: "orgId", label: "机构编号" },
      { key: "org", label: "机构名称" },
      { key: "topic", label: "课程题目" },
      { key: "speech", label: "TED题目" },
      { key: "photo", label: "照片", kind: "image" },
      { key: "poster", label: "入围海报", legacy: true },
      { key: "preliminaryScore", label: "初赛原分", kind: "optionalNum" },
      { key: "prior", label: "复赛原分", kind: "optionalNum" },
      { key: "qualifierRank", label: "晋级名次", kind: "optionalNum" }
    ]
  },
  judges: {
    label: "评委",
    fields: [
      { key: "id", label: "评委编号" },
      { key: "name", label: "姓名", aliases: ["实名"] },
      { key: "org", label: "机构名称", aliases: ["机构", "单位", "所属机构"] },
      { key: "role", label: "评委身份", kind: "role" },
      { key: "room", label: "教室编号", kind: "room" },
      { key: "phone", label: "已验证手机号", legacy: true },
      { key: "userId", label: "平台用户编号", legacy: true }
    ]
  },
  sessions: {
    label: "场次",
    fields: [
      { key: "id", label: "场次编号" },
      { key: "kind", label: "环节", kind: "stage" },
      { key: "period", label: "场别", aliases: ["上下午"], kind: "period" },
      { key: "teacher", label: "教师编号", kind: "teacher" },
      { key: "room", label: "教室编号", kind: "room" },
      { key: "round", label: "轮次或演讲顺序", kind: "num" },
      { key: "time", label: "时间" }
    ]
  },
  merits: {
    label: "优秀奖",
    fields: [
      { key: "id", label: "教师编号" },
      { key: "name", label: "姓名" },
      { key: "org", label: "机构名称" }
    ]
  }
};
export const rosterFields = (section: Section, config: JudgingConfig) =>
  spec[section].fields.filter(
    (f) => !f.legacy && (f.key !== "preliminaryScore" || config.scoringPlan === "withQualifiers")
  );
export const sections = Object.keys(spec) as Section[];
export type Row = Record<string, any>;
export function emptyRow(section: Section, c: JudgingConfig): Row {
  const roles = judgingRoles(c);
  const initialRole = (roles.find((r) => baseJudgeRole(r.id) === "experience") ?? roles[0])?.id ?? "";
  const defaults: Partial<Record<NonNullable<Field["kind"]>, string | number | boolean | null>> = {
    roundMode: false,
    num: 1,
    optionalNum: null,
    stage: "class",
    role: initialRole
  };
  return Object.fromEntries(
    spec[section].fields
      .filter((f) => f.key !== "rounds" && f.key !== "period")
      .map((f) => [f.key, f.kind && f.kind in defaults ? defaults[f.kind] : ""])
  );
}
export function displayField(f: Field, v: any, c: JudgingConfig): string {
  if (f.kind === "roundMode") return v ? "全部轮次" : "逐轮开放";
  if (f.kind === "role") return v ? judgingRoleLabel(c, v) || v : "";
  if (f.kind === "stage") return v === "ted" ? "TED" : "课堂";
  if (f.kind === "room") return c.rooms.find((r) => r.id === v)?.name || v || "—";
  if (f.kind === "teacher") return c.teachers.find((t) => t.id === v)?.name || v;
  return String(v ?? "");
}
export async function prepareImport(file: File, current: JudgingConfig, selected: Section) {
  const sheets = await readExternalCheckinWorkbook(file),
    next: JudgingConfig = JSON.parse(JSON.stringify(current)),
    changes: { name: string; count: number }[] = [];
  for (const sheet of sheets) {
    const section =
      sections.find((k) => spec[k].label === sheet.name) ?? (sheets.length === 1 ? selected : null);
    if (!section) continue;
    const fields = spec[section].fields,
      header = sheet.rows[0] ?? [],
      indexes = fields.map((f) =>
        header.findIndex((h) => [f.label, f.key, ...(f.aliases || [])].includes(h.trim()))
      );
    if (indexes[0] < 0) throw new Error(sheet.name + "缺少列：" + fields[0].label);
    const existing = new Map((next[section] as Row[]).map((row) => [row.id, row])),
      seen = new Set<string>();
    sheet.rows.slice(1).forEach((cells, i) => {
      if (!cells.some((x) => x.trim())) return;
      const id = cells[indexes[0]]?.trim();
      if (!id || seen.has(id)) throw new Error(sheet.name + " 第 " + (i + 2) + " 行编号为空或重复");
      seen.add(id);
      const record = { ...emptyRow(section, next), ...existing.get(id) };
      fields.forEach((f, j) => {
        if (indexes[j] < 0) return;
        const v = (cells[indexes[j]] ?? "").trim();
        if (f.kind === "num" || f.kind === "optionalNum") {
          if (v === "" && f.kind === "num")
            throw new Error(sheet.name + " 第 " + (i + 2) + " 行缺少" + f.label);
          record[f.key] = v === "" ? null : Number(v);
        } else if (f.kind === "roundMode") {
          if (!v) return;
          if (!["全部轮次", "逐轮开放"].includes(v))
            throw new Error(sheet.name + " 第 " + (i + 2) + " 行评分开放方式请填「全部轮次」或「逐轮开放」");
          record[f.key] = v === "全部轮次";
        } else if (f.kind === "period") {
          if (!v) return;
          if (["am", "上午", "上午场"].includes(v)) record.period = "am";
          else if (["pm", "下午", "下午场"].includes(v)) record.period = "pm";
          else throw new Error(sheet.name + " 第 " + (i + 2) + " 行场别请填「上午场」或「下午场」");
        } else if (f.kind === "role") {
          const roles = judgingRoles(next);
          const match = roles.find((r) => r.id === v) ?? roles.find((r) => r.label === v);
          const legacy =
            v === legacyExperienceLabel &&
            roles.some((r) => r.id === "experience" && r.label === roleLabels.experience);
          record[f.key] = match?.id ?? (legacy ? "experience" : v);
        } else if (f.kind === "stage") record[f.key] = v === "课堂" ? "class" : v === "TED" ? "ted" : v;
        else record[f.key] = v;
      });
      existing.set(id, record);
    });
    Object.assign(next, { [section]: [...existing.values()] });
    changes.push({ name: spec[section].label, count: seen.size });
  }
  if (!changes.some((x) => x.count > 0)) throw new Error("工作簿没有可导入的数据行");
  return { next, changes };
}
export async function rosterTemplate(c: JudgingConfig) {
  const x = await import("xlsx"),
    book = x.utils.book_new();
  for (const k of sections) {
    const f = rosterFields(k, c),
      data = (c[k] as Row[]).map((row) =>
        f.map((field) => {
          if (field.key === "rounds") return classroomRounds(row as JudgingRoom, c.sessions);
          if (field.kind === "period") return periodNames[sessionPeriod(row as JudgingSession)];
          return field.kind === "role" || field.kind === "roundMode"
            ? displayField(field, row[field.key], c)
            : (row[field.key] ?? "");
        })
      );
    const ws = x.utils.aoa_to_sheet([f.map((v) => v.label), ...data]);
    ws["!cols"] = f.map(() => ({ wch: 22 }));
    x.utils.book_append_sheet(book, ws, spec[k].label);
  }
  x.writeFile(book, "赛课排场与评委名单.xlsx");
}
export function schedule(c: JudgingConfig) {
  if (!c.rooms.length) throw new Error("请先设置教室");
  if (!c.teachers.length) throw new Error("请先添加选手，再生成排场");
  const rooms = c.rooms.map((room) => ({ id: room.id, rounds: classroomRounds(room, c.sessions) }));
  if (rooms.some((room) => !Number.isInteger(room.rounds) || room.rounds < 1 || room.rounds > 250))
    throw new Error("请为每间教室填写 1 至 250 的整数轮数");
  const capacity = rooms.reduce((sum, room) => sum + room.rounds, 0);
  if (c.teachers.length > capacity)
    throw new Error(
      "当前可排 " + capacity + " 位，名单有 " + c.teachers.length + " 位选手，请增加教室或课堂轮数"
    );
  const slots: { room: string; round: number }[] = [];
  for (let round = 1; slots.length < c.teachers.length; round++) {
    for (const room of rooms) if (round <= room.rounds) slots.push({ room: room.id, round });
  }
  const existing = new Map(c.sessions.map((s) => [s.kind + "/" + s.teacher, s]));
  const usedIds = new Set(c.sessions.map((s) => s.id));
  function sessionId(kind: string, teacher: string) {
    const saved = existing.get(kind + "/" + teacher);
    if (saved) return saved.id;
    const candidate = kind + "-" + teacher;
    const id =
      candidate.length <= 64 && !usedIds.has(candidate) ? candidate : kind + "-" + crypto.randomUUID();
    usedIds.add(id);
    return id;
  }
  const times = new Map(c.sessions.map((s) => [[s.kind, s.room, s.round].join("/"), s.time]));
  return c.teachers.flatMap((t, i) => {
    const { room, round } = slots[i];
    return [
      {
        id: sessionId("class", t.id),
        teacher: t.id,
        kind: "class" as const,
        period: existing.get("class/" + t.id)?.period ?? "am",
        room,
        round,
        time: times.get(["class", room, round].join("/")) || ""
      },
      {
        id: sessionId("ted", t.id),
        teacher: t.id,
        kind: "ted" as const,
        period: existing.get("ted/" + t.id)?.period ?? "pm",
        room: "",
        round: i + 1,
        time: times.get("ted//" + (i + 1)) || ""
      }
    ];
  });
}
export function rehearsalRoster(eventId: string, current: JudgingConfig): JudgingConfig {
  const c = defaultJudgingConfig();
  c.rooms = c.rooms.slice(0, 1);
  c.teachers = [
    {
      id: "T01",
      name: "联排选手",
      orgId: "S01",
      org: "联排机构",
      topic: "用动作讲一个故事",
      speech: "我的课堂观察",
      photo: "",
      poster: "",
      prior: 88,
      qualifierRank: 1
    }
  ];
  c.sessions = schedule(c);
  const roles = judgingRoles(current);
  c.judges = judgeRoles.flatMap((base, i) => {
    const role = roles.find((r) => baseJudgeRole(r.id) === base)?.id;
    if (!role) return [];
    return [
      {
        id: "J0" + (i + 1),
        name: i === 1 || i === 2 ? "林小雨" : i === 0 ? "陈晨" : "赵宁",
        org: ["青苗教研室", "晨光舞蹈中心", "星禾艺术学校", "云帆教研室"][i],
        role,
        room: base === "expert" ? "" : "R1",
        userId: rehearsalUserId(eventId, "J0" + (i + 1)),
        phone: ""
      }
    ];
  });
  return c;
}
