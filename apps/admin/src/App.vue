<template>
  <main v-if="!ready" class="login-page">
    <el-card class="login-card" shadow="never">
      <h1>会务运营平台</h1>
      <p>正在恢复登录状态...</p>
    </el-card>
  </main>

  <main v-else-if="!admin" class="login-page">
    <el-card class="login-card" shadow="never">
      <h1>{{ browserTitle }}</h1>
      <p>请使用后台账号登录。</p>
      <el-form :model="loginForm" label-position="top" @submit.prevent>
        <el-form-item label="用户名">
          <el-input v-model="loginForm.username" autocomplete="username" />
        </el-form-item>
        <el-form-item label="密码">
          <el-input v-model="loginForm.password" type="password" autocomplete="current-password" show-password />
        </el-form-item>
        <el-button type="primary" class="full-button" :loading="loading" @click="submitLogin">登录</el-button>
      </el-form>
    </el-card>
  </main>

  <div v-else-if="admin.conferenceScopeMode === 'ASSIGNED' && scopedModule" :class="scopedModule.pageClass">
    <nav :class="{ 'scoped-invitation-nav': currentRoute.path === '/invitations' }" aria-label="工作台导航">
      <el-button v-if="hasPermission('conference:view')" @click="navigateTo('/dashboard')">返回授权会议工作台</el-button>
      <el-button v-for="item in otherModules" :key="item.path" @click="navigateTo(item.path)">{{ item.menuTitle }}</el-button>
      <span>{{ admin.displayName || admin.username }}</span><el-button @click="logout">退出登录</el-button>
    </nav>
    <component v-if="hasPermission(currentRoute.permission)" :is="currentRoute.component" />
    <el-result v-else icon="warning" :title="'无' + currentRoute.menuTitle + '权限'" />
  </div>
  <ScopedConferenceWorkspace v-else-if="admin.conferenceScopeMode === 'ASSIGNED'" />
  <AdminLayout v-else />
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref, watchEffect } from "vue";
import { ElMessage } from "element-plus";
import AdminLayout from "./layouts/AdminLayout.vue";
import ScopedConferenceWorkspace from "./pages/conferences/ScopedConferenceWorkspace.vue";
import { currentRoute, navigateTo, replaceRoute, routes } from "./router";
import { getTheme } from "./services/admin";
import { useAdminSession } from "./stores/admin-session";

const { admin, ready, init, login, logout, hasPermission } = useAdminSession();
const loading = ref(false);
const loginForm = reactive({ username: "admin", password: "" });
const browserTitle = ref("会务运营平台");

// Only these standalone modules are available outside the assigned conference workspace.
const scopedModules = [
  { path: "/live-board", pageClass: "scoped-live-board-page" },
  { path: "/invitations", pageClass: "scoped-invitation-page" },
  { path: "/judging", pageClass: "scoped-judging-page" },
  { path: "/certificates", pageClass: "scoped-certificate-page" }
].flatMap(item => {
  const route = routes.find(route => route.path === item.path);
  return route?.permission ? [{ ...item, permission: route.permission, menuTitle: route.menuTitle }] : [];
});
const scopedModule = computed(() => scopedModules.find(item => item.path === currentRoute.value.path));
const allowedModules = computed(() => scopedModules.filter(item => hasPermission(item.permission)));
const otherModules = computed(() => allowedModules.value.filter(item => item !== scopedModule.value));

watchEffect(() => {
  if (!admin.value) return;
  const route = currentRoute.value;
  if (admin.value.conferenceScopeMode === "ASSIGNED") {
    // The scoped dashboard is the conference workspace, not the global data dashboard.
    const workspace = hasPermission("conference:view");
    if (route.path === "/dashboard" && workspace) return;
    if (scopedModule.value && hasPermission(route.permission)) return;
    const home = workspace ? "/dashboard" : allowedModules.value[0]?.path;
    if (home) replaceRoute(home);
    return;
  }
  if (hasPermission(route.permission)) return;
  const home = hasPermission("dashboard:view") ? "/dashboard"
    : hasPermission("live-board:view") ? "/live-board"
    : routes.find(item => !item.hidden && hasPermission(item.permission))?.path;
  if (home) replaceRoute(home);
});

onMounted(async () => {
  await init();
  await loadBrand();
});

async function loadBrand() {
  if (!admin.value || admin.value.conferenceScopeMode === "ASSIGNED" || !hasPermission("theme:view")) {
    document.title = browserTitle.value;
    return;
  }
  try {
    const theme = await getTheme();
    const config = theme.config as Record<string, unknown>;
    const nextTitle = typeof config.browserTitle === "string" && config.browserTitle.trim() ? config.browserTitle.trim() : browserTitle.value;
    const iconUrl = typeof config.browserIconUrl === "string" ? config.browserIconUrl.trim() : "";
    browserTitle.value = nextTitle;
    document.title = nextTitle;
    if (iconUrl) {
      setFavicon(iconUrl);
    }
  } catch {
    document.title = browserTitle.value;
  }
}

function setFavicon(url: string) {
  let link = document.querySelector<HTMLLinkElement>("link[rel='icon']");
  if (!link) {
    link = document.createElement("link");
    link.rel = "icon";
    document.head.appendChild(link);
  }
  link.href = url;
}

async function submitLogin() {
  loading.value = true;
  try {
    await login(loginForm.username, loginForm.password);
    await loadBrand();
    ElMessage.success("登录成功");
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : "登录失败");
  } finally {
    loading.value = false;
  }
}
</script>

<style scoped>
.scoped-live-board-page { height: 100vh; height: 100dvh; display: flex; flex-direction: column; min-width: 0; }
.scoped-live-board-page nav { display: flex; align-items: center; flex: none; gap: 8px; padding: 6px 14px; background: #fff; border-bottom: 1px solid var(--admin-color-border); overflow-x: auto; }
.scoped-live-board-page nav span { margin-left: auto; white-space: nowrap; }
.scoped-live-board-page nav :deep(.el-button) { margin-left: 0; }
.scoped-invitation-page { padding: 24px; max-width: 1600px; margin: auto; }
.scoped-invitation-nav { display: flex; justify-content: flex-end; align-items: center; flex-wrap: wrap; gap: 12px; margin-bottom: 20px; }
@media (max-width: 640px) { .scoped-invitation-page { padding: 16px; } }
</style>
