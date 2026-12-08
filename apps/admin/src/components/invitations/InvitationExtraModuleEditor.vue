<template>
  <div class="extra-module-editor">
    <InvitationContactsEditor
      v-if="module.type === 'contacts'"
      :module="module"
      :campaign-id="campaignId"
      :disabled="disabled"
      @patch="$emit('patch', $event)"
    />
    <template v-if="module.type === 'video' || module.type === 'audio'">
      <el-form-item :label="module.type === 'video' ? '视频素材' : '音频素材'"
        ><InvitationAssetField
          :model-value="settings.mediaUrl"
          :campaign-id="campaignId"
          :kind="module.type"
          :label="module.type === 'video' ? '视频' : '音频'"
          :disabled="disabled"
          @update:model-value="patchSettings({ mediaUrl: $event })"
      /></el-form-item>
      <el-form-item v-if="module.type === 'video'" label="视频封面"
        ><InvitationImageField
          :model-value="settings.posterUrl"
          :campaign-id="campaignId"
          label="视频封面"
          :disabled="disabled"
          @update:model-value="patchSettings({ posterUrl: $event })"
      /></el-form-item>
    </template>
    <template v-if="module.type === 'map'">
      <el-form-item label="会场地址"
        ><el-input
          :model-value="settings.address"
          :disabled="disabled"
          maxlength="300"
          @update:model-value="patchSettings({ address: $event })"
      /></el-form-item>
      <div class="extra-fields">
        <el-form-item label="纬度（WGS84）"
          ><el-input-number
            :model-value="settings.latitude"
            :min="-90"
            :max="90"
            :precision="6"
            :controls="false"
            :disabled="disabled"
            @update:model-value="
              patchSettings({ latitude: $event ?? null })
            " /></el-form-item
        ><el-form-item label="经度（WGS84）"
          ><el-input-number
            :model-value="settings.longitude"
            :min="-180"
            :max="180"
            :precision="6"
            :controls="false"
            :disabled="disabled"
            @update:model-value="patchSettings({ longitude: $event ?? null })"
        /></el-form-item>
      </div>
      <el-form-item label="地图缩放"
        ><el-slider
          :model-value="settings.zoom"
          :min="3"
          :max="18"
          :disabled="disabled"
          @update:model-value="patchSettings({ zoom: Number($event) })"
      /></el-form-item>
    </template>
    <el-form-item
      v-if="module.type === 'guests' || module.type === 'links'"
      label="展示形式"
      ><el-radio-group
        :model-value="settings.layout"
        :disabled="disabled"
        @update:model-value="
          patchSettings({ layout: $event === 'list' ? 'list' : 'grid' })
        "
        ><el-radio-button value="grid">{{
          module.type === "guests" ? (guestDirectory ? "嘉宾名单" : "照片网格") : "网格"
        }}</el-radio-button
        ><el-radio-button value="list">{{
          module.type === "guests" ? "人物介绍卡" : "纵向列表"
        }}</el-radio-button></el-radio-group
      ></el-form-item
    >
    <template v-if="module.type === 'carousel'">
      <el-form-item label="切换效果"
        ><el-select
          :model-value="settings.effect"
          :disabled="disabled"
          aria-label="轮播切换效果"
          @update:model-value="patchSettings({ effect: $event })"
          ><el-option label="水平滑动" value="slide" /><el-option
            label="淡入淡出"
            value="fade" /><el-option
            label="立体旋转"
            value="coverflow" /><el-option
            label="翻转"
            value="flip" /></el-select
      ></el-form-item>
      <div class="extra-fields">
        <el-form-item label="自动轮播"
          ><el-switch
            :model-value="settings.autoplay"
            :disabled="disabled"
            @update:model-value="
              patchSettings({ autoplay: Boolean($event) })
            " /></el-form-item
        ><el-form-item v-if="settings.autoplay" label="切换间隔（秒）"
          ><el-input-number
            :model-value="settings.interval / 1000"
            :min="3"
            :max="15"
            :disabled="disabled"
            @update:model-value="
              patchSettings({ interval: Number($event) * 1000 })
            "
        /></el-form-item>
      </div>
    </template>
    <div
      v-if="module.type === 'carousel' || module.type === 'video'"
      class="extra-fields"
    >
      <el-form-item label="画面比例"
        ><el-select
          :model-value="settings.ratio"
          :disabled="disabled"
          @update:model-value="patchSettings({ ratio: $event })"
          ><el-option
            v-for="ratio in ['16/9', '4/3', '1/1', '3/4']"
            :key="ratio"
            :label="ratio.replace('/', ' : ')"
            :value="ratio" /></el-select
      ></el-form-item>
      <el-form-item label="图片适应"
        ><el-radio-group
          :model-value="settings.fit"
          :disabled="disabled"
          @update:model-value="
            patchSettings({ fit: $event === 'cover' ? 'cover' : 'contain' })
          "
          ><el-radio-button value="contain">完整显示</el-radio-button
          ><el-radio-button value="cover">铺满</el-radio-button></el-radio-group
        ></el-form-item
      >
    </div>
    <template v-if="module.type === 'tabs'">
      <el-form-item label="显示讨论备注"
        ><el-switch
          :model-value="settings.showNote"
          :disabled="disabled"
          aria-label="显示讨论备注"
          @update:model-value="patchSettings({ showNote: Boolean($event) })"
      /></el-form-item>
      <el-form-item label="讨论备注"
        ><el-input
          :model-value="settings.note"
          type="textarea"
          :rows="5"
          maxlength="2000"
          show-word-limit
          :disabled="disabled"
          aria-label="讨论备注"
          @update:model-value="patchSettings({ note: $event })"
      /></el-form-item>
      <el-button
        :disabled="disabled"
        :icon="Document"
        @click="patchSettings({ note: INVITATION_DISCUSSION_NOTE })"
        >使用共创说明</el-button
      >
    </template>
    <el-form-item v-if="module.type === 'tabs'" label="展示形式">
      <el-radio-group
        :model-value="settings.layout"
        :disabled="disabled"
        @update:model-value="
          patchSettings({ layout: $event === 'list' ? 'list' : 'grid' })
        "
      >
        <el-radio-button value="grid">标签切换</el-radio-button>
        <el-radio-button value="list">议题列表</el-radio-button>
      </el-radio-group>
    </el-form-item>
    <div
      v-if="module.type === 'organizations'"
      class="organization-display-fields"
    >
      <el-form-item label="展示方式">
        <el-radio-group
          :model-value="
            settings.organizationLayout === 'canvas'
              ? 'canvas'
              : settings.layout
          "
          :disabled="disabled"
          aria-label="组织展示方式"
          @update:model-value="setOrganizationLayout(String($event))"
        >
          <el-radio-button value="grid">并排展示</el-radio-button>
          <el-radio-button value="list">逐行展示</el-radio-button>
          <el-radio-button value="canvas">自由画布</el-radio-button>
        </el-radio-group>
      </el-form-item>
      <el-form-item
        v-if="
          settings.organizationLayout !== 'canvas' && settings.layout === 'grid'
        "
        label="每行数量"
      >
        <el-select
          :model-value="settings.logoColumns"
          :disabled="disabled"
          aria-label="Logo 每行数量"
          @update:model-value="patchSettings({ logoColumns: $event })"
        >
          <el-option
            v-for="count in [2, 3, 4]"
            :key="count"
            :label="`${count} 个`"
            :value="count"
          />
        </el-select>
      </el-form-item>
      <el-form-item
        v-if="settings.organizationLayout !== 'canvas'"
        label="Logo 统一高度"
      >
        <el-slider
          :model-value="settings.logoHeight"
          :min="32"
          :max="96"
          :step="4"
          :disabled="disabled"
          aria-label="Logo 统一高度"
          :format-tooltip="(value: number) => `${value}px`"
          @update:model-value="patchSettings({ logoHeight: Number($event) })"
        />
      </el-form-item>
      <el-form-item label="显示单位名称">
        <el-switch
          :model-value="settings.showOrganizationNames"
          :disabled="disabled"
          aria-label="显示单位名称"
          @update:model-value="
            patchSettings({ showOrganizationNames: Boolean($event) })
          "
        />
      </el-form-item>
    </div>
    <InvitationOrganizationImport
      v-if="module.type === 'organizations'"
      :module="module"
      :campaign-id="campaignId"
      :disabled="disabled"
      @append="appendOrganizations"
    />
    <InvitationOrganizationCanvasEditor
      v-if="
        module.type === 'organizations' &&
        settings.organizationLayout === 'canvas'
      "
      :module="module"
      :page-design="pageDesign"
      :disabled="disabled"
      @patch="$emit('patch', $event)"
    />
    <template
      v-if="
        ['carousel', 'tabs', 'links', 'organizations'].includes(module.type)
      "
    >
      <div class="extra-items-heading">
        <h3>
          {{
            module.type === "organizations"
              ? "组织单位"
              : module.type === "tabs"
                ? settings.layout === "list"
                  ? "讨论议题"
                  : "标签页"
                : module.type === "links"
                  ? "链接项目"
                  : "轮播图片"
          }}
        </h3>
        <el-button
          :icon="Plus"
          :disabled="
            disabled ||
            items.length >=
              (module.type === 'organizations'
                ? INVITATION_ORGANIZATION_LIMIT
                : 20)
          "
          :title="
            module.type === 'organizations' &&
            items.length >= INVITATION_ORGANIZATION_LIMIT
              ? `组织单位最多添加 ${INVITATION_ORGANIZATION_LIMIT} 个`
              : undefined
          "
          @click="addItem"
          >{{
            module.type === "organizations" ? "添加单位" : "添加项目"
          }}</el-button
        >
      </div>
      <el-empty v-if="!items.length" description="暂无项目" :image-size="64" />
      <el-collapse v-model="opened">
        <el-collapse-item
          v-for="(item, index) in items"
          :key="item.id"
          :name="item.id"
          :title="`${String(index + 1).padStart(2, '0')}　${item.title || '未命名项目'}`"
        >
          <div class="extra-item-commands">
            <el-button
              :icon="Top"
              title="项目上移"
              aria-label="项目上移"
              :disabled="disabled || index === 0"
              @click="move(index, -1)"
            /><el-button
              :icon="Bottom"
              title="项目下移"
              aria-label="项目下移"
              :disabled="disabled || index === items.length - 1"
              @click="move(index, 1)"
            /><el-button
              :icon="Delete"
              title="删除项目"
              aria-label="删除项目"
              :disabled="disabled"
              @click="setItems(items.filter((_, i) => i !== index))"
            />
          </div>
          <el-form-item
            :label="
              module.type === 'organizations' ? '角色 / 分组' : '项目标题'
            "
            ><el-input
              :model-value="item.title"
              :disabled="disabled"
              maxlength="120"
              @update:model-value="patchItem(index, { title: $event })"
          /></el-form-item>
          <el-form-item
            v-if="module.type !== 'links'"
            :label="
              module.type === 'organizations'
                ? '单位 Logo（选填）'
                : '图片（选填）'
            "
            ><InvitationImageField
              :model-value="item.imageUrl"
              :campaign-id="campaignId"
              :label="
                module.type === 'organizations' ? '单位 Logo' : '项目图片'
              "
              :disabled="disabled"
              @update:model-value="patchItem(index, { imageUrl: $event })"
          /></el-form-item>
          <template v-if="module.type === 'links'"
            ><el-form-item label="图标"
              ><el-select
                :model-value="item.icon"
                :disabled="disabled"
                @update:model-value="patchItem(index, { icon: $event })"
                ><el-option
                  v-for="(label, icon) in iconLabels"
                  :key="icon"
                  :label="label"
                  :value="icon" /></el-select></el-form-item
          ></template>
          <InvitationRichTextEditor
            v-if="module.type === 'tabs'"
            :key="item.id"
            :model-value="item.body"
            :page-design="pageDesign"
            :campaign-id="campaignId"
            :disabled="disabled"
            @update:model-value="patchItem(index, { body: $event })"
          />
          <el-form-item
            v-else
            :label="
              module.type === 'organizations'
                ? '单位名称（选填）'
                : '说明（选填）'
            "
            ><el-input
              :model-value="item.description"
              :disabled="disabled"
              type="textarea"
              :rows="3"
              maxlength="2000"
              @update:model-value="patchItem(index, { description: $event })"
          /></el-form-item>
          <el-form-item label="超链接（HTTPS / tel: / mailto:）"
            ><el-input
              :model-value="item.href"
              :disabled="disabled"
              maxlength="1500"
              @update:model-value="patchItem(index, { href: $event })"
          /></el-form-item>
        </el-collapse-item>
      </el-collapse>
    </template>
    <el-form-item v-if="module.type === 'search'" label="搜索范围"
      ><el-tag>议程</el-tag><el-tag>嘉宾</el-tag
      ><el-tag>公开名单</el-tag></el-form-item
    >
  </div>
</template>
<script setup lang="ts">
import { computed, ref } from "vue";
import { Plus, Delete, Top, Bottom, Document } from "@element-plus/icons-vue";
import {
  INVITATION_DISCUSSION_NOTE,
  INVITATION_ORGANIZATION_LIMIT,
  createInvitationLayer,
  arrangeInvitationOrganizations,
  normalizeInvitationModuleSettings,
  type InvitationModule,
  type InvitationModuleItem,
  type InvitationModuleSettings,
  type InvitationPageDesign,
} from "@conference/shared";
import InvitationAssetField from "./InvitationAssetField.vue";
import InvitationImageField from "./InvitationImageField.vue";
import InvitationRichTextEditor from "./InvitationRichTextEditor.vue";
import { ElMessage } from "element-plus";
import InvitationOrganizationImport from "./InvitationOrganizationImport.vue";
import InvitationOrganizationCanvasEditor from "./InvitationOrganizationCanvasEditor.vue";
import InvitationContactsEditor from "./InvitationContactsEditor.vue";
const props = defineProps<{
  guestDirectory?: boolean;
  module: InvitationModule;
  campaignId: string;
  disabled?: boolean;
  pageDesign?: InvitationPageDesign;
}>();
const emit = defineEmits<{ patch: [value: Partial<InvitationModule>] }>();
const settings = computed(() =>
  normalizeInvitationModuleSettings(props.module.settings),
);
const items = computed(() => props.module.items || []),
  opened = ref<string[]>([]);
const iconLabels = {
  link: "链接",
  location: "地点",
  calendar: "日历",
  phone: "电话",
  ticket: "票券",
  video: "视频",
  document: "文档",
  star: "星标",
};
function patchSettings(value: Partial<InvitationModuleSettings>) {
  if (!props.disabled)
    emit("patch", { settings: { ...settings.value, ...value } });
}
function setItems(value: InvitationModuleItem[]) {
  if (!props.disabled) emit("patch", { items: value });
}
function appendOrganizations(
  added: InvitationModuleItem[],
  replaceId?: string,
) {
  if (props.disabled) return;
  const previous = items.value.filter(
    (item) => !replaceId || item.id !== replaceId,
  );
  if (previous.length + added.length > INVITATION_ORGANIZATION_LIMIT) {
    ElMessage.warning("单位数量已变化，已上传 Logo 可从素材库选取");
    return;
  }
  if (settings.value.organizationLayout !== "canvas") {
    setItems([...previous, ...added]);
    return;
  }
  // Append a band beneath the existing artwork. Preserve its pixel positions
  // as the persisted frames are percentages of the total canvas height.
  const base =
    props.module.organizationCanvas ||
    arrangeInvitationOrganizations(props.module).organizationCanvas!;
  const fallback = arrangeInvitationOrganizations(props.module).items || [];
  const existing = previous.map((item) => ({
    ...item,
    frame: item.frame || fallback.find((unit) => unit.id === item.id)?.frame,
  }));
  const labels = base.labels;
  const title = added[0].title;
  const columns = added.every((item) => !item.imageUrl)
    ? 1
    : settings.value.logoColumns;
  const lastLabel = labels
    .filter((label) => label.enabled)
    .sort((a, b) => b.y - a.y)[0];
  const needsTitle = lastLabel?.text !== title;
  const bottom = Math.max(
    0,
    ...existing.map(({ frame }) => (frame ? frame.y + frame.height : 0)),
    ...labels.map((label) => label.y + label.height),
  );
  const top = (base.height * bottom) / 100 + 24;
  const rowHeight = base.width * 0.15;
  const unitTop = top + (needsTitle ? 54 : 0);
  const height = Math.ceil(
    Math.max(
      base.height,
      unitTop + Math.ceil(added.length / columns) * rowHeight + 16,
    ),
  );
  if (
    height > 6000 ||
    (needsTitle && labels.length >= INVITATION_ORGANIZATION_LIMIT)
  ) {
    ElMessage.warning("画布空间不足。可切换自动排列，再从素材库添加这些 Logo");
    return;
  }
  const scale = base.height / height;
  const stretch = <T extends { y: number; height: number }>(frame: T) => ({
    ...frame,
    y: frame.y * scale,
    height: frame.height * scale,
  });
  const units = added.map((item, i) => ({
    ...item,
    frame: {
      x: 4 + ((i % columns) * 92) / columns,
      y: ((unitTop + Math.floor(i / columns) * rowHeight) * 100) / height,
      width: 92 / columns - 4,
      height: ((rowHeight - 12) * 100) / height,
    },
  }));
  emit("patch", {
    items: [
      ...existing.map((item) =>
        item.frame ? { ...item, frame: stretch(item.frame) } : item,
      ),
      ...units,
    ],
    organizationCanvas: {
      ...base,
      height,
      labels: [
        ...labels.map(stretch),
        ...(needsTitle
          ? [
              {
                ...createInvitationLayer(crypto.randomUUID(), title),
                label: "分组标题",
                align: "left" as const,
                x: 4,
                y: (top * 100) / height,
                width: 92,
                height: (42 * 100) / height,
                fontSize: 28,
                color: props.module.style?.accentColor || "#8b693b",
              },
            ]
          : []),
      ],
    },
  });
}
function setOrganizationLayout(value: string) {
  if (props.disabled) return;
  if (value === "canvas")
    emit("patch", {
      ...(!props.module.organizationCanvas
        ? arrangeInvitationOrganizations(props.module)
        : {}),
      settings: { ...settings.value, organizationLayout: "canvas" },
    });
  else
    patchSettings({
      organizationLayout: "auto",
      layout: value === "list" ? "list" : "grid",
    });
}
function patchItem(index: number, value: Partial<InvitationModuleItem>) {
  const item = items.value[index];
  if (
    props.module.type === "organizations" &&
    settings.value.organizationLayout === "canvas" &&
    item &&
    !item.frame &&
    !item.imageUrl &&
    !item.description.trim() &&
    (value.imageUrl || value.description?.trim())
  ) {
    appendOrganizations([{ ...item, ...value }], item.id);
    return;
  }
  setItems(
    items.value.map((item, i) => (i === index ? { ...item, ...value } : item)),
  );
}
function addItem() {
  const id = crypto.randomUUID();
  setItems([
    ...items.value,
    {
      id,
      title:
        props.module.type === "organizations"
          ? items.value.find((item) => opened.value.includes(item.id))?.title ||
            "主办单位"
          : "",
      description: "",
      imageUrl: "",
      href: "",
      icon: "link",
      body: [],
    },
  ]);
  opened.value = [id];
}
function move(index: number, delta: number) {
  const next = [...items.value];
  [next[index], next[index + delta]] = [next[index + delta], next[index]];
  setItems(next);
}
</script>
<style scoped>
.organization-display-fields {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0 24px;
}
.organization-display-fields :deep(.el-select),
.organization-display-fields :deep(.el-slider) {
  width: 100%;
}
@media (max-width: 700px) {
  .organization-display-fields {
    grid-template-columns: 1fr;
  }
}
.extra-module-editor {
  padding: 12px 0;
  min-width: 0;
}
.extra-fields {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0 24px;
}
.extra-items-heading {
  display: flex;
  justify-content: space-between;
  align-items: center;
  border-top: 1px solid #e3e8eb;
  padding-top: 24px;
  margin-top: 12px;
}
.extra-items-heading h3 {
  font-size: 15px;
  font-weight: 600;
}
.extra-item-commands {
  display: flex;
  gap: 6px;
  justify-content: flex-end;
  margin-bottom: 16px;
}
.extra-item-commands :deep(.el-button + .el-button) {
  margin: 0;
}
.extra-module-editor :deep(.el-select) {
  width: 100%;
}
.extra-module-editor :deep(.el-collapse-item__header) {
  font-size: 14px;
  overflow-wrap: anywhere;
  height: auto;
  min-height: 52px;
}
.extra-module-editor :deep(.el-tag) {
  margin-right: 8px;
}
@media (max-width: 600px) {
  .extra-fields {
    grid-template-columns: 1fr;
  }
  .extra-items-heading {
    gap: 8px;
  }
}
</style>
