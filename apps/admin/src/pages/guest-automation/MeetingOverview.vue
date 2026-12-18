<template>
  <div class="ga-stack">
    <div class="ga-line ga-space">
      <div>
        <h2>会议概览 · {{ overview.total }} 场</h2>
        <p class="ga-tip">此处仅汇总正式数据。维护真实服务群和通知请进入嘉宾服务中心。</p>
      </div>
      <form class="ga-line lookup" @submit.prevent="load">
        <el-input v-model="keyword" placeholder="搜索会议名称" clearable aria-label="会议名称" @clear="load" />
        <el-button native-type="submit" :loading="loading" :icon="Search">查询</el-button>
      </form>
    </div>
    <el-alert v-if="error" type="error" :closable="false" :title="error" />
    <el-table v-loading="loading" :data="overview.items.slice((page - 1) * size, page * size)" row-key="id" empty-text="没有符合条件的会议">
      <AdminTableIndex :page="page" :page-size="size" />
      <el-table-column prop="title" label="会议名称" min-width="190" />
      <el-table-column prop="groups" label="服务群" width="95" align="right" />
      <el-table-column prop="plans" label="通知计划" width="110" align="right" />
      <el-table-column label="操作" width="148">
        <template #default="{ row }">
          <el-button type="primary" link @click="navigateTo('/wecom/guest-service', {conferenceId:row.id})">嘉宾服务中心 →</el-button>
        </template>
      </el-table-column>
    </el-table>
    <p v-if="overview.items.length < overview.total" class="ga-tip">仅显示前 {{ overview.items.length }} 场，请输入更具体的会议名称查找。</p>
    <el-pagination v-model:current-page="page" :page-size="size" :total="overview.items.length" :pager-count="5"
      class="ga-pages" layout="prev,pager,next" hide-on-single-page />
  </div>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from "vue";
import { Search } from "@element-plus/icons-vue";
import AdminTableIndex from "../../components/AdminTableIndex.vue";
import { apiRequest, toQuery } from "../../services/api";
import { navigateTo } from "../../router";
import type { ConferenceSummary } from "./model";

const keyword = ref("");
const page = ref(1), size = 15;
const loading = ref(false);
const error = ref("");
const overview = ref<{ items: ConferenceSummary[]; total: number }>({ items: [], total: 0 });
let controller: AbortController | undefined;

async function load() {
  controller?.abort();
  controller = new AbortController();
  const { signal } = controller;
  loading.value = true;
  error.value = "";
  try {
    const result = await apiRequest<typeof overview.value>(
      "/admin/wecom/guest-automation/overview" + toQuery({ keyword: keyword.value.trim() }), { signal }
    );
    if (!signal.aborted) {
      overview.value = result;
      page.value = 1;
    }
  } catch (e) {
    if (!signal.aborted) {
      overview.value = { items: [], total: 0 };
      error.value = e instanceof Error ? e.message : "会议概览加载失败，请重新查询";
    }
  } finally {
    if (!signal.aborted) loading.value = false;
  }
}
onMounted(load);
onBeforeUnmount(() => controller?.abort());
</script>

<style scoped>
.lookup { width:min(100%, 360px); }
.lookup .el-input { flex:1; min-width:125px; }
</style>
