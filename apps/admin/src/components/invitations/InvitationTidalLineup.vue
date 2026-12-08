<template>
  <div v-if="guests.length < 2 && !directory" class="tidal-solo">
    <div>
      <span v-if="solo">{{ status(solo) }}</span>
      <strong v-if="solo">{{ guestName(solo.name).name }}<em>{{ guestName(solo.name).alias }}</em></strong>
      <strong v-else>{{ speaker }}</strong>
      <div v-if="solo" class="tidal-role">{{ presenterRole(solo) }}</div>
    </div>
    <img
      v-if="portrait"
      :src="url(portrait)"
      :alt="solo?.name || speaker || '嘉宾头像'"
      loading="lazy"
    />
  </div>
  <div v-else class="tidal-groups">
    <div
      v-for="(group, index) in groups"
      :key="index"
      class="tidal-group"
      :class="{
        'tidal-pair': group.length <= 2,
        'tidal-text-only': !group.some(person => person.imageUrl),
      }"
    >
      <div class="tidal-list">
        <div
          v-for="guest in group"
          :key="guest.id"
          :data-guest-id="directory ? guest.id : undefined"
          class="tidal-person"
        >
          <strong>{{ guest.name }}</strong>
          <span>{{ status(guest) }}</span>
          <div v-if="guest.organization || guest.role" class="tidal-role">
            {{ presenterRole(guest) }}
          </div>
          <details v-if="directory && biography(guest)" class="tidal-bio">
            <summary>{{ guest.organization || guest.role ? '嘉宾介绍' : presenterRole(guest) }}</summary>
            <div>{{ biography(guest) }}</div>
          </details>
          <div v-else-if="!guest.organization && !guest.role" class="tidal-role">
            {{ presenterRole(guest) }}
          </div>
        </div>
      </div>
      <div v-if="group.some(person => person.imageUrl)" class="tidal-photos" aria-hidden="true">
        <template v-for="guest in group" :key="guest.id">
          <div v-if="guest.imageUrl" class="tidal-photo">
            <img :src="url(guest.imageUrl)" loading="lazy" alt="" />
            <span>{{ guestName(guest.name).name }}</span>
          </div>
        </template>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue";
import type { InvitationGuest } from "@conference/shared";
import { guestName, presenterRole } from "../../utils/invitation-presenters";

const props = defineProps<{
  guests: InvitationGuest[];
  assetOrigin: string;
  speaker?: string;
  image?: string;
  directory?: boolean;
}>();
const solo = computed(() => props.guests[0]);
const portrait = computed(() => props.image || solo.value?.imageUrl);
const groups = computed(() => {
  const rows: InvitationGuest[][] = [];
  let offset = 0;
  while (offset < props.guests.length) {
    const left = props.guests.length - offset;
    const count = left === 7 || left === 8 ? 4 : 6;
    rows.push(props.guests.slice(offset, offset + count));
    offset += count;
  }
  return rows;
});
const url = (src: string) => src.startsWith("/uploads/") ? props.assetOrigin + src : src;
const status = (guest: InvitationGuest) => guest.status === "CONFIRMED" ? "确认出席" : "拟邀";
function biography(guest: InvitationGuest) {
  const copy = guest.biography?.trim() || "";
  return guest.role || guest.organization ? copy : copy.slice(presenterRole(guest).length).trim();
}
</script>

<style scoped>
.tidal-solo,
.tidal-groups {
  grid-column: 1 / -1;
  min-width: 0;
  color: #15130f;
  text-align: left;
  line-height: 1.48;
  font-size: var(--invite-agenda-meta-size, 12px);
}
.tidal-solo {
  display: flex;
  justify-content: flex-end;
  align-items: center;
  gap: 6px;
  min-height: 65px;
  padding-left: 6%;
  margin-top: 14px;
  border-radius: 0 5px 5px 0;
  background: linear-gradient(95deg, transparent, #fdf8e2 27%, #fffcf1 72%, #ead9b9);
  text-align: right;
}
.tidal-solo > div {
  padding: 8px 0 9px 10%;
  text-wrap: balance;
}
.tidal-solo > div:only-child { padding-right: 16px; }
.tidal-solo strong {
  font-family: var(--invite-heading);
  font-size: calc(1em + 6px);
  font-weight: 800;
}
.tidal-solo em {
  font: 500 .72em/1.3 var(--invite-global-font);
  white-space: normal;
}
.tidal-solo span, .tidal-person > span {
  color: #795f39;
  font-size: 11px;
}
.tidal-solo span { margin-right: 6px; }
.tidal-solo img {
  flex: none;
  width: clamp(76px, 23cqw, 135px);
  aspect-ratio: 1;
  object-fit: cover;
  object-position: center 20%;
  align-self: end;
  margin-top: -20px;
  border-radius: 48% 48% 5px 0;
  mask-image: radial-gradient(ellipse 66% 84% at 52% 68%, black 58%, transparent 100%);
}
.tidal-role { margin-top: 3px; color: #344b48; text-wrap: pretty; }
.tidal-groups {
  display: grid;
  gap: 18px;
}
.tidal-group {
  display: grid;
  grid-template-columns: minmax(0, 46fr) minmax(0, 54fr);
  align-items: center;
  background: linear-gradient(98deg, #fffdf3 16%, #fcf5e3 45%, #fdf8e2b0 58%, #fdf8e208 100%);
  border-radius: 22px 4px 4px 22px;
  padding: clamp(14px, 4cqw, 24px) 7px clamp(14px, 4cqw, 24px) clamp(14px, 4cqw, 24px);
  gap: 10px;
}
.tidal-pair { grid-template-columns: minmax(0, 60fr) minmax(0, 40fr); }
.tidal-text-only {
  grid-template-columns: 1fr;
  padding-right: 15px;
  background: #fdf8e2;
  border-radius: 14px;
}
.tidal-list {
  display: grid;
  gap: 12px;
}
.tidal-person strong {
  font-size: clamp(14px, 3.7cqw, 18px);
  font-weight: 720;
}
.tidal-person > span { display: inline-block; margin-left: 4px; }
.tidal-bio {
  margin-top: 3px;
  color: #344b48;
  white-space: pre-line;
}
.tidal-bio summary {
  cursor: pointer;
  list-style: none;
}
.tidal-bio summary::-webkit-details-marker { display: none; }
.tidal-bio summary::after {
  content: "";
  display: inline-block;
  width: 5px;
  height: 5px;
  margin: 0 3px 3px 5px;
  border: solid currentColor;
  border-width: 0 1px 1px 0;
  transform: rotate(45deg);
}
.tidal-bio[open] summary::after { transform: rotate(225deg); }
.tidal-bio[open] > div { padding-top: 5px; }
.tidal-photos {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px 7px;
}
.tidal-pair .tidal-photos { grid-template-columns: 1fr; }
.tidal-photo { text-align: center; }
.tidal-photo img {
  width: 100%;
  aspect-ratio: .95;
  display: block;
  border-radius: 48% 48% 4px 4px;
  object-fit: cover;
  object-position: center 20%;
  mask-image: linear-gradient(black 72%, transparent);
}
.tidal-photo span {
  display: inline-block;
  position: relative;
  vertical-align: top;
  margin-top: -13px;
  color: #fdf8e2;
  background: #0a4550;
  border: 1px solid #dac3a8;
  border-radius: 3px;
  font-size: clamp(11px, 2.9cqw, 14px);
  padding: 2px 7px;
  line-height: 1.35;
}
.tidal-photo:only-child { grid-column: 1/-1; }
.tidal-photo:last-child:nth-child(odd):not(:first-child) {
  grid-column: 1/-1;
  width: 50%;
  justify-self: center;
}
@container (max-width: 349px) {
  .tidal-group { gap: 6px; }
  .tidal-photos { column-gap: 4px; }
  .tidal-solo { padding-left: 3%; gap: 4px; }
  .tidal-solo span { margin-right: 4px; }
  .tidal-solo em { font-size: .65em; }
}
</style>
