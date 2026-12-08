<template>
  <div v-if="!roundtable || guests.length < 2" class="tidal-speakers">
    <div
      v-for="guest in guests.length ? guests : [null]"
      :key="guest?.id || 'speaker'"
      class="tidal-solo"
    >
      <div>
        <span v-if="guest">{{ status(guest) }}</span>
        <strong v-if="guest">{{ guestName(guest.name).name }}<em>{{ guestName(guest.name).alias }}</em></strong>
        <strong v-else>{{ speaker }}</strong>
        <div v-if="guest" class="tidal-role">{{ presenterRole(guest) }}</div>
      </div>
      <img
        v-if="portrait(guest)"
        :src="url(portrait(guest))"
        :alt="guest?.name || speaker || '嘉宾头像'"
        loading="lazy"
      />
    </div>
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
        <div v-for="guest in group" :key="guest.id" class="tidal-person">
          <strong>{{ guest.name }}</strong>
          <span>{{ status(guest) }}</span>
          <div class="tidal-role">{{ presenterRole(guest) }}</div>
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
  roundtable: boolean;
}>();
const portrait = (guest: InvitationGuest | null) =>
  (props.guests.length <= 1 && props.image) || guest?.imageUrl || "";
const groups = computed(() => {
  const rows: InvitationGuest[][] = [];
  let offset = 0;
  while (offset < props.guests.length) {
    // Balance longer panels across rows, with up to four speakers per group.
    const left = props.guests.length - offset;
    const count = Math.ceil(left / Math.ceil(left / 4));
    rows.push(props.guests.slice(offset, offset + count));
    offset += count;
  }
  return rows;
});
const url = (src: string) => src.startsWith("/uploads/") ? props.assetOrigin + src : src;
const status = (guest: InvitationGuest) => guest.status === "CONFIRMED" ? "确认出席" : "拟邀";
</script>

<style scoped>
.tidal-speakers,
.tidal-groups {
  grid-column: 1 / -1;
  min-width: 0;
  color: #15130f;
  text-align: left;
  line-height: 1.48;
  font-size: var(--invite-agenda-meta-size, 12px);
}
.tidal-solo + .tidal-solo { margin-top: 28px; }
.tidal-solo {
  display: flex;
  justify-content: flex-end;
  align-items: center;
  gap: 6px;
  min-height: 65px;
  padding-left: 6%;
  margin-top: 14px;
  border-radius: 0 5px 5px 0;
  background: linear-gradient(100deg, transparent, #f4ead6 35%, #efdfbd 82%, #e4c897);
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
  color: #675132;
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
.tidal-role { margin-top: 3px; color: #514636; text-wrap: pretty; }
.tidal-groups {
  display: grid;
  gap: 18px;
}
.tidal-group {
  display: grid;
  grid-template-columns: minmax(0, 46fr) minmax(0, 54fr);
  align-items: center;
  background: linear-gradient(105deg, #fffdf8 15%, #fbf5e9 47%, #e5cca4 100%);
  border-radius: 16px 4px 4px 16px;
  border: 1px solid #e6d6b8;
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
  background: #675132;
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
