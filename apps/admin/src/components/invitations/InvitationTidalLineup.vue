<template>
  <div class="tidal-lineup">
    <div
      v-for="group in groups"
      :key="group[0].id"
      :class="group.length > 1 ? 'tidal-group' : 'tidal-solo'"
    >
      <component
        :is="person.more ? 'details' : 'div'"
        v-for="person in group"
        :key="person.id"
        class="tidal-person"
        :class="{ 'tidal-text-only': !person.image, 'tidal-cutout': cutouts.get(person.image) }"
      >
        <component
          :is="person.more ? 'summary' : 'div'"
          class="tidal-person-head"
          :aria-label="person.more ? person.fullName + '的嘉宾介绍' : undefined"
        >
          <img
            v-if="person.image"
            :src="person.image"
            :alt="person.fullName ? '' : '嘉宾头像'"
            class="tidal-portrait"
            loading="lazy"
            decoding="async"
            @load="group.length === 1 && checkBackdrop($event, person.image)"
            @error="failedImages.add(person.image)"
          />
          <span class="tidal-person-copy">
            <span class="tidal-byline">
              <strong>{{ person.name }}<em v-if="person.alias">{{ person.alias }}</em></strong>
              <span v-if="group.length > 1 && person.status" class="tidal-status">{{ person.status }}</span>
            </span>
            <span v-if="person.summary" class="tidal-role">{{ person.summary }}</span>
            <span v-if="group.length === 1 && (person.status || person.more)" class="tidal-person-meta">
              <span v-if="person.status" class="tidal-status">{{ person.status }}</span>
              <span v-if="person.more" class="tidal-bio-toggle" aria-hidden="true">
                <span class="when-closed">展开介绍</span><span class="when-open">收起介绍</span>
              </span>
            </span>
          </span>
          <span v-if="person.more && group.length > 1" class="tidal-disclosure" aria-hidden="true"></span>
        </component>
        <div v-if="person.more" class="tidal-bio">{{ person.more }}</div>
      </component>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, reactive } from "vue";
import type { InvitationGuest } from "@conference/shared";
import { guestName, presenterProfile } from "../../utils/invitation-presenters";

const props = defineProps<{
  guests: InvitationGuest[];
  assetOrigin: string;
  speaker?: string;
  image?: string;
  roundtable: boolean;
}>();

const failedImages = reactive(new Set<string>());
const cutouts = reactive(new Map<string, boolean>());

async function checkBackdrop(event: Event, src: string) {
  if (cutouts.has(src)) return;
  cutouts.set(src, false);
  let photo = event.currentTarget as HTMLImageElement;
  try {
    // The editor can serve media from a separate API origin. Keep the displayed
    // image independent of pixel access, including for external photo URLs.
    const url = new URL(photo.currentSrc);
    if (url.origin !== window.location.origin) {
      if (url.origin !== props.assetOrigin || !url.pathname.startsWith("/uploads/")) return;
      photo = new Image();
      photo.crossOrigin = "anonymous";
      photo.src = url.href;
      await photo.decode();
    }
    const canvas = document.createElement("canvas");
    const size = 24;
    canvas.width = canvas.height = size;
    const context = canvas.getContext("2d");
    if (!context) return;
    context.drawImage(photo, 0, 0, size, size);
    const { data } = context.getImageData(0, 0, size, size);
    let clearEdge = 0;
    let solid = 0;
    let widest = 0;
    let occupiedRows = 0;
    for (let y = 0; y < size; y++) {
      let rowWidth = 0;
      for (let x = 0; x < size; x++) {
        const alpha = data[(y * size + x) * 4 + 3];
        if (alpha > 230) rowWidth++;
        if (alpha < 24 && (y < 3 || x < 3 || x >= size - 3)) clearEdge++;
      }
      if (rowWidth) {
        occupiedRows++;
        widest = Math.max(widest, rowWidth);
        solid += rowWidth;
      }
    }
    // Rows of equal width indicate a rectangular photo on transparent padding.
    if (clearEdge >= size * 2 && solid >= size * 2 && solid < widest * occupiedRows * .9)
      cutouts.set(src, true);
  } catch {
    // Pixel reads are optional. The ordinary photo is already displayed.
  }
}
const profiles = computed(() => {
  const guests = props.guests.length ? props.guests : [null];
  return guests.map((guest) => {
    const fullName = guest?.name || props.speaker || "";
    const src = (guests.length === 1 && props.image) || guest?.imageUrl || "";
    const image = src.startsWith("/uploads/") ? props.assetOrigin + src : src;
    return {
      id: guest?.id || "speaker",
      fullName,
      ...guestName(fullName),
      image: failedImages.has(image) ? "" : image,
      status: guest ? (guest.status === "CONFIRMED" ? "确认出席" : "拟邀") : "",
      ...(guest ? presenterProfile(guest) : { summary: "", more: "" }),
    };
  });
});
const groups = computed(() => {
  const people = profiles.value;
  if (!props.roundtable) return people.map((person) => [person]);
  const rows = [];
  for (let offset = 0; offset < people.length;) {
    // Keep longer panels balanced and show up to four people together.
    const left = people.length - offset;
    const count = Math.ceil(left / Math.ceil(left / 4));
    rows.push(people.slice(offset, offset + count));
    offset += count;
  }
  return rows;
});
</script>

<style scoped>
.tidal-lineup {
  --lineup-wash: linear-gradient(90deg, var(--tidal-ivory, #fffbf3), #fbf5e8 16%, #f4e8cf 55%, #e9d5ad);
  grid-column: 1 / -1;
  min-width: 0;
  display: grid;
  gap: 12px;
  margin-top: 3px;
  color: var(--stage-ink);
  font: inherit;
  text-align: start;
}
.tidal-person,
.tidal-person-copy {
  min-width: 0;
}
.tidal-person-head {
  display: flex;
  align-items: center;
  gap: clamp(10px, 3cqw, 18px);
  min-height: 44px;
  padding-block: 3px;
  overflow-wrap: anywhere;
}
summary.tidal-person-head {
  cursor: pointer;
  list-style: none;
}
summary.tidal-person-head::-webkit-details-marker { display: none; }
summary.tidal-person-head:focus-visible {
  outline: 2px solid var(--stage-gold);
  outline-offset: 3px;
  border-radius: 4px;
}
.tidal-portrait {
  flex: none;
  display: block;
  width: clamp(48px, 14cqw, 68px);
  aspect-ratio: 4 / 5;
  object-fit: cover;
  object-position: center 25%;
  border-radius: 4px;
  background: var(--tidal-ivory);
}
.tidal-person-copy {
  flex: 1;
}
.tidal-byline {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 2px 8px;
}
.tidal-byline strong {
  font: 700 calc(var(--invite-agenda-meta-size, 12px) + 5px) / 1.4 var(--invite-heading);
}
.tidal-byline em {
  font: 400 .78em / 1.4 var(--invite-global-font);
  color: var(--stage-detail);
}
.tidal-status {
  color: var(--stage-detail);
  font: 400 11px / 1.4 var(--invite-global-font);
  white-space: nowrap;
}
.tidal-role,
.tidal-bio {
  color: var(--stage-detail);
  font-size: var(--invite-agenda-meta-size, 12px);
  line-height: var(--invite-agenda-line-height, 1.65);
  overflow-wrap: anywhere;
}
.tidal-role {
  display: block;
  margin-top: 3px;
}
.tidal-disclosure {
  flex: none;
  width: 7px;
  height: 7px;
  margin-inline: 2px 5px;
  border: solid var(--stage-gold);
  border-width: 0 1.5px 1.5px 0;
  transform: rotate(45deg);
}
.tidal-person[open] > .tidal-person-head .tidal-disclosure {
  transform: rotate(225deg);
}
.tidal-bio {
  padding-block: 6px 2px;
  white-space: pre-line;
}
.tidal-solo > .tidal-person {
  --portrait-gold: #70502c;
  --portrait-detail: #574a39;
  --portrait-inset: clamp(11px, 3.6cqw, 22px);
  --portrait-width: clamp(76px, 24cqw, 118px);
  background: var(--lineup-wash);
  color: #352b21;
}
.tidal-solo .tidal-person-head {
  position: relative;
  min-height: var(--portrait-width);
  padding: 0 calc(var(--portrait-width) + var(--portrait-inset)) 0 var(--portrait-inset);
}
.tidal-solo summary:focus-visible { outline-color: var(--portrait-gold); }
.tidal-solo .tidal-portrait {
  position: absolute;
  inset-inline-end: 0;
  bottom: 0;
  width: var(--portrait-width);
  height: 100%;
  max-height: clamp(115px, 34cqw, 168px);
  aspect-ratio: auto;
  border-radius: 0;
  background: transparent;
}
.tidal-solo .tidal-cutout .tidal-portrait {
  height: calc(100% + clamp(8px, 2.4cqw, 12px));
  object-fit: contain;
  object-position: right bottom;
}
.tidal-solo .tidal-person-copy {
  padding-block: clamp(9px, 2.6cqw, 14px);
  text-align: start;
}
.tidal-solo .tidal-person-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: 3px 12px;
  margin-block-start: 6px;
}
.tidal-solo .tidal-text-only .tidal-person-head {
  min-height: 44px;
  padding-inline-end: var(--portrait-inset);
}
.tidal-solo .tidal-text-only .tidal-person-copy { padding-block: 5px; }
.tidal-solo .tidal-text-only .tidal-person-meta { margin-block-start: 2px; }
.tidal-solo .tidal-byline strong {
  font-size: calc(var(--invite-agenda-meta-size, 12px) + 7px);
  line-height: 1.3;
}
.tidal-solo .tidal-byline em {
  color: var(--portrait-detail);
  font-size: .70em;
  letter-spacing: normal;
}
.tidal-solo .tidal-status,
.tidal-bio-toggle {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  color: var(--portrait-gold);
  font: 500 11px / 1.4 var(--invite-global-font);
}
.tidal-solo .tidal-role,
.tidal-solo .tidal-bio {
  color: var(--portrait-detail);
}
.tidal-solo .tidal-role {
  margin-block-start: 3px;
  text-wrap: balance;
}
.tidal-solo .tidal-status { color: #6f604b; }
.tidal-bio-toggle::after {
  content: "";
  width: 5px;
  height: 5px;
  border: solid currentColor;
  border-width: 0 1px 1px 0;
  transform: translateY(-1px) rotate(45deg);
}
.tidal-person[open] .tidal-bio-toggle::after {
  transform: translateY(1px) rotate(225deg);
}
.tidal-bio-toggle .when-open,
.tidal-person[open] .tidal-bio-toggle .when-closed { display: none; }
.tidal-person[open] .tidal-bio-toggle .when-open { display: inline; }
.tidal-solo .tidal-bio {
  margin-inline: var(--portrait-inset);
  padding-block: 7px 14px;
}
.tidal-group {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  align-items: start;
  gap: 16px clamp(12px, 3cqw, 24px);
  background: var(--lineup-wash);
  color: #352b21;
  --stage-detail: #574a39;
  padding: 14px clamp(10px, 3cqw, 18px);
}
.tidal-group .tidal-portrait {
  width: clamp(42px, 10cqw, 58px);
}
@container (max-width: 480px) {
  .tidal-group .tidal-person-head {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 7px 4px;
  }
  .tidal-group .tidal-portrait { grid-column: 1 / -1; }
}
@media (hover: hover) {
  .tidal-group summary.tidal-person-head:hover strong { color: var(--stage-gold); }
  .tidal-solo summary:hover .tidal-bio-toggle { color: #50391f; }
}
@media screen and (prefers-reduced-motion: no-preference) {
  .invitation-motion .tidal-disclosure,
  .invitation-motion .tidal-bio-toggle::after {
    transition: transform 180ms ease-out;
  }
  .invitation-motion .tidal-person[open] > .tidal-bio {
    animation: tidal-bio-appear 220ms cubic-bezier(.18,.78,.25,1) both;
  }
}
@keyframes tidal-bio-appear {
  from { opacity: 0; transform: translateY(-3px); }
  to { opacity: 1; transform: translateY(0); }
}
</style>
