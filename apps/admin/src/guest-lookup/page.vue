<template>
  <LookupExperience
    v-if="meta" :meta="meta" :busy="busy" :need-code="needCode" :result="result" :error="error"
    @submit="lookup" @edit="edit" @reset="load"
  />
  <main v-else class="lookup-state" :aria-busy="busy">
    <p v-if="busy" role="status">正在加载会议信息…</p>
    <template v-else>
      <h1>嘉宾现场查询</h1>
      <p role="alert">{{ error }}</p>
      <button type="button" @click="load">重新加载</button>
    </template>
  </main>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from "vue";
import type { GuestLookupMeta, GuestLookupResult } from "@conference/shared";
import LookupExperience from "../components/guest-lookup/LookupExperience.vue";
import { API_BASE_URL } from "../config";

type Reply = { status: "matched"; result: GuestLookupResult } | { status: "needCode" | "notFound" };
const meta = ref<GuestLookupMeta | null>(null);
const result = ref<GuestLookupResult | null>(null);
const needCode = ref(false);
const busy = ref(true);
const error = ref("");

const route = location.pathname.match(/^\/api\/guest-lookups\/([\w-]{32})\/page\/?$/);
const token = route?.[1] || (import.meta.env.DEV ? new URLSearchParams(location.search).get("token") : "");
const api = route ? "/api" : API_BASE_URL.replace(/\/$/, "");
let active: AbortController | undefined;

// Only one request can update this view. Leaving or resetting also invalidates a pending match.
async function request<T>(success: (data: T) => void, body?: { name: string; code: string; version: number }) {
  error.value = "";
  if (!token || !/^[\w-]{32}$/.test(token)) {
    error.value = "链接无效，请重新扫描现场二维码。";
    busy.value = false;
    return;
  }
  busy.value = true;
  const controller = new AbortController();
  active = controller;
  const timeout = window.setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(api + "/guest-lookups/" + token + (body ? "/query" : ""), {
      ...(body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
      signal: controller.signal, cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer", redirect: "error"
    });
    if (active !== controller) return;
    if (response.status === 409 || response.status === 404) {
      meta.value = null;
      error.value = response.status === 409
        ? "会务安排已更新，请重新加载后查询。"
        : "当前查询未开放或链接已失效，请联系现场工作人员。";
      return;
    }
    if (response.status === 429) {
      error.value = "查询次数过多，请稍后再试。";
      return;
    }
    const payload = await response.json().catch(() => null);
    if (active !== controller) return;
    if (!response.ok || payload?.code !== "OK" || !payload.data) {
      error.value = "暂时无法查询，请稍后重试。";
      return;
    }
    success(payload.data);
  } catch {
    if (active === controller) error.value = "连接未完成，请检查网络后重试。";
  } finally {
    window.clearTimeout(timeout);
    if (active === controller) {
      active = undefined;
      busy.value = false;
    }
  }
}

function clear() {
  active?.abort();
  active = undefined;
  meta.value = null;
  result.value = null;
  needCode.value = false;
  error.value = "";
}

function load() {
  clear();
  window.scrollTo(0, 0);
  void request<GuestLookupMeta>((data) => {
    meta.value = data;
    document.title = data.title + " · 嘉宾现场查询";
  });
}

function edit(field: "name" | "code") {
  error.value = "";
  if (field === "name") needCode.value = false;
}

function lookup(values: { name: string; code: string }) {
  if (!meta.value || busy.value) return;
  void request<Reply>((data) => {
    if (data.status === "matched") {
      result.value = data.result;
      window.scrollTo(0, 0);
    } else if (data.status === "needCode") {
      needCode.value = true;
    } else {
      error.value = "未查到匹配的安排，请核对填写内容或联系现场工作人员。";
    }
  }, { ...values, version: meta.value.version });
}

function restore(event: PageTransitionEvent) {
  if (event.persisted) load();
}

onMounted(() => {
  window.addEventListener("pagehide", clear);
  window.addEventListener("pageshow", restore);
  load();
});
onBeforeUnmount(() => {
  window.removeEventListener("pagehide", clear);
  window.removeEventListener("pageshow", restore);
  clear();
});
</script>

<style>
body { margin: 0; background: #f8f7f2; }
.lookup-state {
  margin: 0 auto; padding: 24vh 24px 40px; max-width: 400px; text-align: center;
  font: 16px/1.8 -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif;
  color: #344b53;
}
.lookup-state h1 { font-size: 23px; color: #112e3d; }
.lookup-state button {
  margin-top: 12px; background: #086459; color: #fff; border: none; padding: 10px 32px;
  font: inherit; border-radius: 10px; cursor: pointer;
}
</style>
