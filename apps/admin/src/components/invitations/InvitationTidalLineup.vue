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
      >
        <component
          :is="person.more ? 'summary' : 'div'"
          class="tidal-person-head"
          :aria-label="person.more ? person.fullName + '的嘉宾介绍' : undefined"
        >
          <img
            v-if="person.image && !failedImages.has(person.image)"
            :src="person.image"
            :alt="person.fullName ? '' : '嘉宾头像'"
            class="tidal-portrait"
            loading="lazy"
            decoding="async"
            @error="failedImages.add(person.image)"
          />
          <span class="tidal-person-copy">
            <span class="tidal-byline">
              <strong>{{ person.name }}<em v-if="person.alias">{{ person.alias }}</em></strong>
              <span v-if="person.status" class="tidal-status">{{ person.status }}</span>
            </span>
            <span v-if="person.summary" class="tidal-role">{{ person.summary }}</span>
          </span>
          <span v-if="person.more" class="tidal-disclosure" aria-hidden="true"></span>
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
const profiles = computed(() => {
  const guests = props.guests.length ? props.guests : [null];
  return guests.map((guest) => {
    const fullName = guest?.name || props.speaker || "";
    const src = (guests.length === 1 && props.image) || guest?.imageUrl || "";
    return {
      id: guest?.id || "speaker",
      fullName,
      ...guestName(fullName),
      image: src.startsWith("/uploads/") ? props.assetOrigin + src : src,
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
.tidal-solo .tidal-person-head:has(> .tidal-portrait) {
  display: grid;
  grid-template-columns: var(--tidal-time-column) minmax(0, 1fr) auto;
  gap: 10px;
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
.tidal-solo .tidal-person:has(.tidal-portrait) > .tidal-bio {
  margin-inline-start: calc(var(--tidal-time-column) + 10px);
}
.tidal-group {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  align-items: start;
  gap: 16px clamp(12px, 3cqw, 24px);
  padding-block: 14px 4px;
  border-top: 1px solid var(--tidal-rule);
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
  summary.tidal-person-head:hover strong { color: var(--stage-gold); }
}
@media screen and (prefers-reduced-motion: no-preference) {
  .invitation-motion .tidal-disclosure {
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
