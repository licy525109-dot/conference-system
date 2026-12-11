import assert from "node:assert/strict";
import { test } from "node:test";
import { defaultJudgingConfig, judgingRoleLabel, judgingRoles } from "@conference/shared";
import { prepareImport, rosterFields } from "./roster";

test("大众评审 keeps the original role and accepts earlier judge and quota sheets", async () => {
  const config = defaultJudgingConfig();
  assert.equal(config.rubrics.experience.title, "大众评审评分表");
  assert.equal(rosterFields("rooms", config).find((f) => f.key === "experience")?.label, "大众评审配额");
  config.roleOptions = [{ id: "experience", label: "体验席" }];
  assert.equal(judgingRoleLabel(config, "experience"), "大众评审");
  assert.equal(config.roleOptions[0].label, "体验席");
  const judges = new File(["评委编号,评委身份\nJ1,体验席\nJ2,大众评审\nJ3,experience"], "评委.csv");
  const { next } = await prepareImport(judges, config, "judges");
  assert.deepEqual(next.judges.map((j) => j.role), ["experience", "experience", "experience"]);
  const rooms = new File(["教室编号,体验席配额\nR1,23"], "教室.csv");
  const imported = await prepareImport(rooms, config, "rooms");
  assert.equal(imported.next.rooms.find((r) => r.id === "R1")?.experience, 23);
});

test("configured judge names take precedence over the old built-in name", async () => {
  const config = defaultJudgingConfig();
  config.roleOptions = [
    { id: "experience", label: "体验席" },
    { id: "experience_other", label: "大众评审" }
  ];
  assert.deepEqual(judgingRoles(config), config.roleOptions);
  const file = new File(["评委编号,评委身份\nJ1,体验席\nJ2,大众评审"], "评委.csv");
  const { next } = await prepareImport(file, config, "judges");
  assert.deepEqual(next.judges.map((j) => j.role), ["experience", "experience_other"]);
  config.roleOptions = [{ id: "experience_other", label: "体验席" }];
  assert.equal(judgingRoleLabel(config, "experience_other"), "体验席");
  assert.equal((await prepareImport(file, config, "judges")).next.judges[0].role, "experience_other");
});
