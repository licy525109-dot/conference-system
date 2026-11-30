<template>
  <section class="contact-form" aria-label="报名咨询联系方式">
    <header>
      <h4>报名咨询联系方式</h4>
      <el-button
        v-if="modelValue.name || modelValue.phone || modelValue.wechatId || modelValue.qrImageUrl"
        link :disabled="disabled || uploading" @click="emit('update:modelValue', normalizeConferenceDetailContact({}))"
      >清空联系方式</el-button>
    </header>
    <p>电话、微信号、二维码可任选。建议上传单独的微信二维码原图，方便参会者长按识别。</p>
    <el-form label-position="top" :disabled="disabled" class="contact-fields">
      <el-form-item label="联系人称呼">
        <el-input :model-value="modelValue.name" placeholder="如：高老师" maxlength="40" clearable @update:model-value="setField('name', $event)" />
      </el-form-item>
      <el-form-item label="联系电话">
        <el-input :model-value="modelValue.phone" type="tel" maxlength="32" clearable @update:model-value="setField('phone', $event)" />
      </el-form-item>
      <el-form-item label="微信号">
        <el-input :model-value="modelValue.wechatId" maxlength="64" clearable @update:model-value="setField('wechatId', $event)">
          <template #append>
            <el-button :disabled="disabled || !modelValue.phone.trim()" @click="setField('wechatId', modelValue.phone.replace(/[ ()-]/g, ''))">填入手机号</el-button>
          </template>
        </el-input>
      </el-form-item>
      <el-form-item label="微信二维码" class="contact-qr">
        <img v-if="modelValue.qrImageUrl" :src="conferenceDetailImageUrl(modelValue.qrImageUrl)" alt="当前微信二维码" />
        <div class="contact-qr__actions">
          <el-button v-if="hasPermission('material:write')" :loading="uploading" @click="fileInput?.click()">{{ modelValue.qrImageUrl ? "替换二维码" : "上传二维码" }}</el-button>
          <el-button v-if="hasPermission('material:view')" :disabled="uploading" @click="emit('choose-material')">从素材库选择</el-button>
          <el-button v-if="modelValue.qrImageUrl" :disabled="uploading" @click="setField('qrImageUrl', '')">移除二维码</el-button>
        </div>
        <input ref="fileInput" type="file" hidden accept="image/jpeg,image/png,image/webp" aria-label="上传微信二维码图片" @change="uploadQr" />
      </el-form-item>
    </el-form>
  </section>
</template>

<script setup lang="ts">
import { onBeforeUnmount, ref } from "vue";
import { ElMessage } from "element-plus";
import { normalizeConferenceDetailContact, type ConferenceDetailContact } from "@conference/shared";
import { createMaterial } from "../../services/admin";
import { useAdminSession } from "../../stores/admin-session";
import { conferenceDetailImageUrl, isConferenceDetailImageAsset } from "../../utils/conferenceDetailImage";

const props = defineProps<{ modelValue: ConferenceDetailContact; disabled?: boolean }>();
const emit = defineEmits<{
  "update:modelValue": [contact: ConferenceDetailContact];
  "choose-material": [];
  uploading: [busy: boolean];
}>();
const { hasPermission } = useAdminSession();
const fileInput = ref<HTMLInputElement | null>(null);
const uploading = ref(false);
let active = true;
onBeforeUnmount(() => { active = false; });

function setField(key: keyof ConferenceDetailContact, value: string) {
  emit("update:modelValue", { ...props.modelValue, [key]: value });
}

async function uploadQr(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file || props.disabled || uploading.value) return;
  if (!isConferenceDetailImageAsset(file.type, file.name) || file.size > 20 * 1024 * 1024) {
    ElMessage.warning("请选择 20MB 以内的 JPG、PNG 或 WebP 二维码图片");
    return;
  }
  uploading.value = true;
  emit("uploading", true);
  try {
    const asset = await createMaterial({ name: file.name, usage: "conference_detail_contact", file });
    if (active) setField("qrImageUrl", asset.url);
  } catch (error) {
    if (active) ElMessage.error(error instanceof Error ? error.message : "二维码上传失败，请重试");
  } finally {
    uploading.value = false;
    emit("uploading", false);
  }
}
</script>

<style scoped>
.contact-form { padding: 16px; border: 1px solid var(--admin-color-border); border-radius: 6px; }
.contact-form header { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
.contact-form h4 { margin: 0; font-size: 15px; }
.contact-form p { margin: 5px 0 16px; color: var(--admin-color-muted); font-size: 13px; }
.contact-fields { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 16px; }
.contact-fields :deep(.el-form-item) { margin: 0; }
.contact-qr { grid-column: 1 / -1; }
.contact-qr :deep(.el-form-item__content), .contact-qr__actions { display: flex; flex-wrap: wrap; gap: 8px; }
.contact-qr__actions :deep(.el-button) { margin: 0; }
.contact-qr img { width: 76px; height: 76px; object-fit: contain; }
@media (max-width: 780px) { .contact-fields { grid-template-columns: 1fr; } }
</style>
