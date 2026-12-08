import {
  invitationNameKey,
  type InvitationAgendaItem,
  type InvitationGuest,
} from "@conference/shared";

export function guestName(value: string) {
  const match = value.match(/^(.+?)\s*([（(][^）)]+[）)])$/);
  return match ? { name: match[1], alias: match[2] } : { name: value, alias: "" };
}

/** Keep explicit assignments stable on edits. Only infer a lineup when every name is unique. */
export function agendaPresenters(
  item: InvitationAgendaItem,
  guests: InvitationGuest[],
  infer: boolean,
) {
  if (item.guestIds?.length) {
    const people = new Map(guests.map((guest) => [guest.id, guest]));
    return item.guestIds.flatMap((id) => {
      const guest = people.get(id);
      return guest?.name ? [guest] : [];
    });
  }
  if (!infer || !item.speaker) return [];
  const people: InvitationGuest[] = [];
  for (const name of item.speaker.split(/[、，,；;\n]/)) {
    const key = invitationNameKey(name);
    if (!key) return [];
    const matches = guests.filter((guest) =>
      guest.name && (invitationNameKey(guest.name) === key ||
        invitationNameKey(guestName(guest.name).name) === key),
    );
    if (matches.length !== 1 || people.includes(matches[0])) return [];
    people.push(matches[0]);
  }
  return people;
}

export function presenterRole(guest: InvitationGuest) {
  return [guest.organization, guest.role].filter(Boolean).join(" · ") ||
    guest.biography?.trim().split("\n")[0] || "";
}
