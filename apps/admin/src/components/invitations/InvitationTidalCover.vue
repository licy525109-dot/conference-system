<template>
  <header class="tidal-cover">
    <img
      v-if="image && !image.endsWith(TIDAL_COVER)"
      class="tidal-replacement"
      :src="image"
      :alt="content.title"
      fetchpriority="high"
    />
    <div v-else class="tidal-painting">
      <img class="tidal-landscape" :src="image || TIDAL_COVER" alt="" fetchpriority="high" />
      <div class="tidal-top">
        <img :src="logo || '/invitation-art/guanchao-gold.svg'" :alt="logo ? content.host : '观潮会集'" />
        <span>专属邀请函</span>
      </div>
      <div class="tidal-title" :class="{ 'tidal-long': title.length > 24 }">
        <span class="tidal-motto" role="img" aria-label="潮起谋局，潮落定势"></span>
        <h1 :aria-label="content.title || '会议邀请函'">
          {{ title }}<span v-if="station">{{ station }}</span>
        </h1>
      </div>
    </div>
    <div class="tidal-invite">
      <div class="tidal-greeting">
        <span>诚邀</span>
        <strong>{{ recipient.name || "嘉宾" }}{{ recipient.salutation }}</strong>
      </div>
      <p v-if="content.subtitle">{{ content.subtitle }}</p>
      <div v-if="content.dateLabel || content.location" class="tidal-where">
        <span v-if="content.dateLabel"><Calendar />{{ content.dateLabel }}</span>
        <span v-if="content.location"><Location />{{ content.location }}</span>
      </div>
    </div>
  </header>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { Calendar, Location } from "@element-plus/icons-vue";
import { TIDAL_COVER, type InvitationContent, type PublicInvitation } from "@conference/shared";

const props = defineProps<{
  content: InvitationContent;
  recipient: PublicInvitation["recipient"];
  image: string;
  logo: string;
}>();
const station = computed(() => props.content.title.match(/【[^【】]+】$/)?.[0] || "");
const title = computed(() => {
  const name = props.logo ? props.content.title : props.content.title.replace(/^观潮会集\s*·\s*/, "");
  return name.slice(0, name.length - station.value.length) || "会议邀请函";
});
</script>

<style scoped>
.tidal-cover {
  container-type: inline-size;
  background: var(--tidal-ivory);
  color: var(--invite-body-color);
}
.tidal-replacement {
  display: block;
  width: 100%;
  height: auto;
}
.tidal-painting {
  position: relative;
  isolation: isolate;
  overflow: hidden;
  padding: 5cqw 5.6cqw 56cqw;
  background: #fdf5e9;
}
.tidal-landscape {
  position: absolute;
  width: 100%;
  height: auto;
  left: 0;
  bottom: 0;
  z-index: -2;
  mask-image: linear-gradient(transparent, black 12%);
}
.tidal-painting::before,
.tidal-painting::after {
  content: "";
  position: absolute;
  inset: 0;
  background: rgb(28 18 4 / var(--invite-hero-overlay));
  z-index: -1;
}
.tidal-painting::after {
  background: linear-gradient(transparent 89%, var(--tidal-ivory));
}
.tidal-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}
.tidal-top img {
  width: 24cqw;
  max-height: 11cqw;
  object-fit: contain;
  object-position: left;
}
.tidal-top span {
  display: flex;
  align-items: center;
  gap: 10px;
  color: #795f39;
  font-size: clamp(11px, 3.1cqw, 16px);
  letter-spacing: .24em;
  font-weight: 600;
}
.tidal-top span::before {
  content: "";
  width: 9cqw;
  height: 1px;
  background: currentColor;
  opacity: .65;
}
.tidal-title {
  display: grid;
  grid-template-columns: 46% minmax(0, 1fr);
  align-items: center;
  gap: 3.6cqw;
  margin-top: 7cqw;
  min-height: 24cqw;
}
.tidal-title .tidal-motto {
  width: 100%;
  height: auto;
  aspect-ratio: 2;
}
.tidal-title h1 {
  box-shadow: -1px 0 0 #ad8c5f;
  padding-left: 3.4cqw;
  text-wrap: pretty;
  color: var(--invite-hero-text);
  font: 800 4.94cqw/1.36 var(--invite-heading);
  letter-spacing: .02em;
}
.tidal-title h1 span {
  display: block;
  margin: 1.1cqw 0 0 -.48em;
  color: #795f39;
  font: 650 3.6cqw/1.4 var(--invite-global-font);
  letter-spacing: .16em;
}
.tidal-long {
  grid-template-columns: 36% minmax(0, 1fr);
}
.tidal-long h1 {
  font-size: 4cqw;
}
.tidal-invite {
  position: relative;
  text-align: center;
  padding: 3cqw 5cqw 5.5cqw;
}
.tidal-greeting {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: .55em;
  font-family: var(--invite-heading);
  color: var(--invite-primary);
  font-size: clamp(16px, 4.4cqw, 23px);
  line-height: 1.55;
}
.tidal-greeting span {
  flex: none;
}
.tidal-greeting::before,
.tidal-greeting::after {
  content: "";
  flex: 0 1 14%;
  height: 1px;
  background: linear-gradient(to right, transparent, currentColor);
}
.tidal-greeting::after {
  transform: scaleX(-1);
}
.tidal-invite p {
  font-size: clamp(15px, 4.2cqw, 22px);
  line-height: 1.6;
  margin-top: 2cqw;
  letter-spacing: .04em;
  text-wrap: balance;
}
.tidal-where {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 7px 1.2em;
  margin-top: 3.8cqw;
  padding-top: 3.2cqw;
  border-top: 1px solid var(--tidal-rule);
  font-size: clamp(12px, 3.45cqw, 17px);
  line-height: 1.6;
}
.tidal-where span {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: .45em;
}
.tidal-cover .tidal-where svg {
  color: var(--invite-primary);
  width: 1.18em;
  height: 1.18em;
}
@media (prefers-reduced-motion: no-preference) {
  .invitation-motion .tidal-title .tidal-motto {
    animation: tidal-ink var(--invite-duration) .08s cubic-bezier(.2,.78,.24,1) both;
  }
  .invitation-motion .tidal-title h1,
  .invitation-motion .tidal-invite {
    animation: tidal-rise var(--invite-duration) .18s cubic-bezier(.2,.78,.24,1) both;
  }
  .invitation-motion .tidal-invite { animation-delay: .32s; }
}
@keyframes tidal-ink {
  from { clip-path: inset(0 100% 0 0); opacity: .35; }
  to { clip-path: inset(0); opacity: 1; }
}
@keyframes tidal-rise {
  from { opacity: 0; transform: translateY(10px); }
  to { opacity: 1; transform: translateY(0); }
}
</style>
