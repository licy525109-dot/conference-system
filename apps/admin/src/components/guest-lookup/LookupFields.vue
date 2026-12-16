<template>
  <section class="mapping">
    <h2>查询条件</h2>
    <div class="pair">
      <label>姓名列
        <el-select :model-value="draft.nameColumn < 0 ? undefined : draft.nameColumn" aria-label="姓名列" placeholder="请选择姓名列" @change="setIdentity('nameColumn', $event)">
          <el-option v-for="(label, col) in draft.headers" :key="label" :label="label" :value="col" :disabled="col === draft.codeColumn" />
        </el-select>
      </label>
      <label>核验列
        <el-select :model-value="draft.codeColumn" aria-label="核验列" @change="setIdentity('codeColumn', $event)">
          <el-option label="未选择" :value="-1" />
          <el-option v-for="(label, col) in draft.headers" :key="label" :label="label" :value="col" :disabled="col === draft.nameColumn" />
        </el-select>
      </label>
    </div>
    <div class="pair">
      <label>核验方式
        <el-radio-group v-model="draft.requireCode" aria-label="核验方式">
          <el-radio-button :value="false">仅重名时</el-radio-button>
          <el-radio-button :value="true">所有人</el-radio-button>
        </el-radio-group>
      </label>
      <label v-if="draft.codeColumn >= 0">手机端核验提示
        <el-input v-model="draft.codeLabel" aria-label="核验提示" maxlength="40" placeholder="如嘉宾编号" />
      </label>
    </div>
    <p class="tip">{{ draft.requireCode ? '每位嘉宾都要提供姓名和核验信息。请提前将核验码告知本人。' : '知道姓名的人就能查看非重名嘉宾的安排。涉及隐私时，请选择所有人核验。' }}</p>
    <div class="heading">
      <h2>展示内容</h2>
      <el-button v-if="canWrite" type="primary" link :disabled="draft.headers.length >= 40" @click="adding = true">＋ 添加统一信息</el-button>
    </div>
    <p class="tip">仅展示以下列，空值自动隐藏。议程可在单元格内换行，也能分成多列。</p>
    <div v-if="draft.fields.length" class="row captions"><span>表格列</span><span>嘉宾看到的标题</span><span>显示方式</span><span>排序与隐藏</span></div>
    <div v-for="(field,i) in draft.fields" :key="field.column" class="row">
      <span class="source">{{ draft.headers[field.column] }}</span>
      <el-input v-model="field.label" :aria-label="draft.headers[field.column] + '展示标题'" maxlength="40" />
      <el-select v-model="field.kind" :aria-label="draft.headers[field.column] + '显示方式'">
        <el-option label="常规" value="normal"/><el-option label="重点" value="highlight"/><el-option label="议程" value="agenda"/>
      </el-select>
      <div class="ops">
        <el-button :icon="ArrowUp" title="上移" :aria-label="'上移' + field.label" text :disabled="i === 0" @click="move(i, -1)" />
        <el-button :icon="ArrowDown" title="下移" :aria-label="'下移' + field.label" text :disabled="i === draft.fields.length - 1" @click="move(i, 1)" />
        <el-button link :aria-label="'隐藏' + field.label" @click="draft.fields.splice(i, 1)">隐藏</el-button>
      </div>
    </div>
    <div v-if="hidden.length" class="hidden">
      <span>未展示的列</span>
      <el-button v-for="col in hidden" :key="col" plain size="small" @click="draft.fields.push(suggestField(draft.headers[col], col))">＋ {{ draft.headers[col] }}</el-button>
    </div>
    <el-dialog v-model="adding" title="添加统一信息" width="min(440px, 94vw)" append-to-body @closed="label = value = ''">
      <div class="mapping">
        <label>标题<el-input v-model="label" maxlength="40" placeholder="例如晚宴时间" /></label>
        <label>所有嘉宾共用的内容<el-input v-model="value" type="textarea" :rows="3" maxlength="2000" placeholder="例如 18:30 开始，请提前 10 分钟入场" /></label>
        <p class="tip">将新增一列，后续可以单独调整每位嘉宾的内容。</p>
      </div>
      <template #footer><el-button @click="adding = false">取消</el-button><el-button type="primary" @click="add">添加到所有人</el-button></template>
    </el-dialog>
  </section>
</template>
<script setup lang="ts">
import { computed, ref } from "vue";
import { ArrowDown, ArrowUp } from "@element-plus/icons-vue";
import { ElMessage } from "element-plus";
import { guestLookupKey, type GuestLookupDraft } from "@conference/shared";
import { suggestField } from "../../utils/guest-lookup-config";

const draft = defineModel<GuestLookupDraft>({ required: true });
defineProps<{ canWrite: boolean }>();
const adding = ref(false), label = ref(""), value = ref("");
const hidden = computed(() => {
  const d = draft.value;
  const used = new Set([d.nameColumn, d.codeColumn, ...d.fields.map(f => f.column)]);
  return d.headers.map((_, i) => i).filter(i => !used.has(i));
});

function setIdentity(key: "nameColumn" | "codeColumn", column: number) {
  const d = draft.value;
  d[key] = column;
  d.fields = d.fields.filter(f => f.column !== column);
  if (key === "codeColumn") d.codeLabel = d.headers[column] || "核验码";
}
function move(i: number, delta: number) {
  const { fields } = draft.value;
  fields.splice(i + delta, 0, ...fields.splice(i, 1));
}
function add() {
  const d = draft.value, name = label.value.trim(), content = value.value.trim();
  if (!name || !content) return ElMessage.warning("请填写标题和内容");
  if (d.headers.some(h => guestLookupKey(h) === guestLookupKey(name))) return ElMessage.warning("表格已有同名列，请更换标题");
  draft.value = { ...d, headers: [...d.headers, name], rows: d.rows.map(row => [...row, content]),
    fields: [...d.fields, suggestField(name, d.headers.length)] };
  adding.value = false;
}
</script>
<style scoped>
.mapping { display: grid; gap: 12px; min-width: 0; grid-template-columns: minmax(0, 1fr); }
.mapping h2 { margin: 0; font-size: 17px; }
.pair { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; }
.mapping label { display: grid; gap: 7px; font-size: 14px; grid-template-columns: minmax(0, 1fr); }
.tip, .captions, .hidden { color: var(--admin-color-muted); font-size: 13px; line-height: 1.65; margin: 0; }
.heading { border-top: 1px solid var(--admin-color-border); padding-top: 20px; margin-top: 8px; display: flex; align-items: center; justify-content: space-between; }
.row { display: grid; align-items: center; grid-template-columns: minmax(85px, 1fr) minmax(96px, 1.55fr) 96px 104px; gap: 10px; }
.source { overflow-wrap: anywhere; font-size: 14px; }
.ops { display: flex; align-items: center; }
.ops .el-button { margin: 0; padding: 6px; }
.hidden { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; margin-top: 4px; }
.hidden .el-button { margin: 0; max-width: 100%; white-space: normal; height: auto; overflow-wrap: anywhere; }
@media(max-width:600px) {
  .pair { grid-template-columns: minmax(0, 1fr); }
  .row { grid-template-columns: minmax(0, 1fr) 105px; padding: 12px 0; border-top: 1px solid var(--admin-color-border); }
  .source { grid-column: 1/-1; }
  .ops { grid-column: 1/-1; }
  .captions { display: none; }
}
</style>
