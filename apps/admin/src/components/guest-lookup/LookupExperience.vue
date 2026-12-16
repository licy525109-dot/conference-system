<template>
  <section class="lookup" :class="['theme-' + meta.theme, { embedded: preview, matched: result }]">
    <header class="masthead">
      <div class="intro">
        <div class="brand">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
            <path d="M2 5.5q5-1 10 2.5 5-3.5 10-2.5v13q-5-1-10 2.5-5-3.5-10-2.5zM12 8v13" stroke-linejoin="round"/>
            <path d="M5.5 10q2 0 4 1m5 0q2-1 4-1m-13 3.5q2 0 4 1m5 0q2-1 4-1" stroke-linecap="round"/>
          </svg>
          嘉宾现场查询
        </div>
        <h1>{{ meta.title || '会务安排' }}</h1>
        <p v-if="!result && meta.description" class="description">{{ meta.description }}</p>
      </div>
      <svg class="landscape" viewBox="0 0 400 112" preserveAspectRatio="none" aria-hidden="true">
        <path d="M0 47 Q42 23 105 50 T244 54 T400 33 V112 H0Z" fill="currentColor" opacity=".13" />
        <path d="M0 75 C96 107 220 -12 349 47 Q375 58 400 52 V112 H0Z" fill="currentColor" opacity=".13" />
        <g fill="none" stroke="currentColor" stroke-width=".8" opacity=".56">
          <path v-for="i in 9" :key="i"
            :d="'M-10 ' + (27+i*5) + ' C91 ' + (15+i*4) + ',129 ' + (99+i*3) + ',242 ' + (59+i*1.6)
              + ' S350 ' + (3+i*6) + ',410 ' + (11+i*5)" />
        </g>
        <path d="M-10 74 C84 85 219 -20 349 47 Q375 58 410 52" stroke="#ead3a5" fill="none" opacity=".85"/>
      </svg>
    </header>

    <div class="body">
      <article v-if="result" class="sheet">
        <div class="result-heading">
          <h2 ref="heading" tabindex="-1">{{ result.name }}<small>的会务安排</small></h2>
          <button class="clear" type="button" :disabled="preview" @click="emit('reset')">清除结果</button>
        </div>
        <dl v-if="result.items.length" class="details">
          <div v-for="(item, index) in result.items" :key="index" :class="item.kind">
            <dt>{{ item.label }}</dt>
            <dd :class="{ short: item.kind === 'highlight' && item.value.length <= 10 }">{{ item.value }}</dd>
          </div>
        </dl>
        <p v-else class="note">暂无个人安排，请联系现场工作人员。</p>
        <button type="button" class="action secondary" :disabled="preview" @click="emit('reset')">重新查询</button>
      </article>

      <form v-else class="sheet" autocomplete="off" :aria-busy="busy" @submit.prevent="submit">
        <label class="field">
          <span>姓名</span>
          <input v-model="name" type="text" :disabled="preview || busy" placeholder="请输入您的完整姓名"
            autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" maxlength="80" required
            pattern=".*\S.*" :enterkeyhint="askCode ? 'next' : 'search'" @input="code = ''; emit('edit', 'name')" />
        </label>
        <label v-if="askCode" class="field">
          <span>{{ codeLabel }}</span>
          <span v-if="needCode && !meta.requireCode" role="status" class="challenge">为区分同名嘉宾，请补充{{ codeLabel }}。</span>
          <input ref="codeInput" v-model="code" type="text" :disabled="preview || busy" :placeholder="'请输入' + codeLabel"
            autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" maxlength="64" required
            pattern=".*\S.*" :aria-label="codeLabel" enterkeyhint="search" @input="emit('edit', 'code')" />
        </label>
        <p v-if="error" class="error" role="alert">{{ error }}</p>
        <button class="action" type="submit" :disabled="preview || busy">
          {{ busy ? '正在查询…' : '查询我的安排' }}
          <svg v-if="!busy" width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M2 10h15m-6-6 6 6-6 6"/>
          </svg>
        </button>
        <button v-if="!preview && (needCode || error)" class="again" type="button" :disabled="busy" @click="emit('reset')">
          清空并刷新
        </button>
      </form>
      <p class="privacy">
        <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
          <rect x="4" y="8" width="12" height="10" rx="2"/><path d="M6.5 8V5.5a3.5 3.5 0 0 1 7 0V8M10 12v2.5"/>
        </svg>
        {{ result ? '使用公共设备时，请在离开前清除结果。' : '填写信息仅用于本次会务查询。' }}
      </p>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, ref, watch } from "vue";
import type { GuestLookupMeta, GuestLookupResult } from "@conference/shared";

const props = defineProps<{
  meta: GuestLookupMeta;
  result?: GuestLookupResult | null;
  needCode?: boolean;
  busy?: boolean;
  error?: string;
  preview?: boolean;
}>();
const emit = defineEmits<{
  (event: "submit", values: { name: string; code: string }): void;
  (event: "edit", field: "name" | "code"): void;
  (event: "reset"): void;
}>();

const name = ref("");
const code = ref("");
const codeInput = ref<HTMLInputElement>();
const heading = ref<HTMLHeadingElement>();
const askCode = computed(() => props.meta.requireCode || props.needCode);
const codeLabel = computed(() => props.meta.codeLabel || "核验码");

function submit() {
  if (props.busy || props.preview) return;
  emit("submit", { name: name.value.trim(), code: askCode.value ? code.value.trim() : "" });
}

watch(() => props.busy, (busy) => {
  if (props.preview || busy) return;
  if (props.result) {
    name.value = code.value = "";
    heading.value?.focus({ preventScroll: true });
  } else if (askCode.value && !props.error) {
    codeInput.value?.focus();
  }
}, { flush: "post" });
</script>

<style scoped>
.lookup {
  --ink: #112c3c; --sky: #17484a; --line: #7ad4be; --accent: #086357; --tint: #eaf5f0;
  --muted: #53656b; --paper: #f8f7f2; --rule: #dde4e1;
  min-height: 100vh; min-height: 100dvh; color: var(--ink); background: var(--paper);
  font: 16px/1.6 -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif;
  overflow-wrap: anywhere; text-align: left; letter-spacing: normal; -webkit-text-size-adjust: 100%;
}
.lookup.theme-blue { --ink: #112948; --sky: #204b77; --line: #8ecde4; --accent: #24578b; --tint: #ebf2fc; }
.lookup.theme-wine { --ink: #3e1c2a; --sky: #682f40; --line: #f5a897; --accent: #853149; --tint: #fdf0ef; }
.lookup.embedded { min-height: 0; }
.lookup * { box-sizing: border-box; }
h1, h2, p, dl, dd { margin: 0; }
.masthead {
  position: relative; overflow: hidden; color: #fff;
  background: linear-gradient(125deg, var(--ink) 12%, var(--sky) 100%);
}
.intro, .body { width: 90%; max-width: 480px; margin: auto; }
.intro { padding: max(40px, env(safe-area-inset-top)) 8px 107px; }
.brand { display: flex; gap: 9px; align-items: center; color: #efdbaf; font-size: 13px; letter-spacing: 2px; font-weight: 550; }
h1 { margin-top: 22px; font: 700 29px/1.45 "Songti SC", "Noto Serif CJK SC", STSong, serif; text-wrap: pretty; }
.description { margin-top: 14px; white-space: pre-wrap; color: #f0f4f5; font-size: 15px; line-height: 1.8; }
.landscape { position: absolute; bottom: 0; left: 0; width: 100%; height: 102px; color: var(--line); pointer-events: none; }
.body { position: relative; margin-top: -43px; padding-bottom: max(32px, env(safe-area-inset-bottom)); }
.sheet { padding: 26px 6% 24px; background: #fff; border-radius: 18px; box-shadow: 0 8px 34px #17352710, 0 1px 4px #17352708; }
.field { display: block; font-weight: 600; }
.field + .field { margin-top: 20px; }
input, button { appearance: none; color: inherit; font: inherit; }
input {
  display: block; width: 100%; min-width: 0; height: 52px; margin-top: 10px; border: 1px solid #b7c6c4;
  border-radius: 10px; padding: 0 14px; font-size: 17px; font-weight: 400; background: #fdfefd;
}
input::placeholder { color: #758386; font-size: 16px; opacity: 1; }
input:focus, button:focus-visible { outline: 2px solid var(--accent); outline-offset: 3px; }
button { border: 0; background: transparent; color: var(--accent); cursor: pointer; padding: 0; min-height: 44px; }
button:disabled { cursor: default; }
.lookup:not(.embedded) button:disabled { opacity: .7; }
.challenge { display: block; font-weight: 400; font-size: 14px; margin-top: 4px; color: var(--muted); }
.action {
  display: flex; align-items: center; justify-content: center; gap: 12px; margin-top: 24px; width: 100%;
  min-height: 52px; border-radius: 10px; font-size: 17px; color: #fff; background: var(--accent); font-weight: 600;
}
.action:active { filter: brightness(.9); }
.again { display: block; margin: 8px auto -10px; font-size: 14px; }
.error { margin-top: 14px; color: #9c351f; font-size: 15px; }
.privacy {
  display: flex; justify-content: center; align-items: flex-start; gap: 5px; margin: 24px 4px 0;
  color: var(--muted); font-size: 13px;
}
.privacy svg { flex: none; margin-top: 2px; }
.matched .intro { padding-top: 25px; padding-bottom: 89px; }
.matched h1 { font-size: 23px; margin-top: 12px; }
.matched .landscape { height: 87px; }
.result-heading { display: flex; justify-content: space-between; align-items: baseline; gap: 12px; }
h2 { font-weight: 650; font-size: 23px; outline: none; text-wrap: pretty; }
h2 small { font-size: 15px; font-weight: 450; margin-left: 5px; color: var(--muted); white-space: nowrap; }
.clear { flex-shrink: 0; margin-block: -10px; font-size: 14px; }
.note { margin-top: 20px; color: var(--muted); }
.details { margin-top: 18px; }
.details > div { padding: 15px 0; border-top: 1px solid var(--rule); }
.normal { display: grid; grid-template-columns: minmax(65px, 30%) 1fr; gap: 12px; }
dt { font-size: 15px; color: var(--muted); line-height: 1.8; }
dd { white-space: pre-wrap; line-height: 1.7; font-weight: 500; font-variant-numeric: tabular-nums; }
.details .highlight { background: var(--tint); color: var(--accent); padding: 14px 17px; border: none; border-radius: 10px; }
.highlight dt { font-size: 14px; color: inherit; }
.highlight dd { font-size: 18px; font-weight: 650; line-height: 1.5; margin-top: 3px; }
.highlight dd.short { font-size: 25px; }
.highlight + .highlight { margin-top: 8px; }
.details .highlight + div { border: none; }
.agenda dt { display: flex; align-items: center; gap: 9px; color: var(--accent); font-size: 16px; font-weight: 600; }
.agenda dt::before { content: ""; flex: none; background: #bf955b; width: 3px; height: 16px; }
.agenda dd { margin-top: 7px; font-weight: 400; line-height: 1.9; }
.secondary { margin-top: 17px; background: #fff; color: var(--accent); border: 1px solid; font-weight: 500; font-size: 16px; }
@media (max-width: 350px) {
  h1 { font-size: 25px; }
  .sheet { padding: 20px 16px; }
  h2 { font-size: 20px; }
}
</style>
