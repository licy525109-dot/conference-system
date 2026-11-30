import type { ConferenceDetailContact, ConferenceDetailRichTextNode } from "@conference/shared";

export interface DetailContactAction {
  kind: "phone" | "wechat";
  value: string;
}

export function additionalDetailContactActions(actions: DetailContactAction[], configured?: ConferenceDetailContact) {
  if (!configured) return actions;
  const phoneKey = (value: string) => value.replace(/[\s()-]/g, "").replace(/^\+86(?=1[3-9]\d{9}$)/, "");
  return actions.filter(action => action.kind === "wechat"
    ? action.value !== configured.wechatId
    : phoneKey(action.value) !== phoneKey(configured.phone));
}

export function findDetailContactActions(text: string): DetailContactAction[] {
  const actions: DetailContactAction[] = [];
  function add(kind: DetailContactAction["kind"], value: string) {
    if (!actions.some((action) => action.kind === kind && action.value === value)) actions.push({ kind, value });
  }

  for (const line of text.split(/[\r\n]/)) {
    // A numeric WeChat ID is only a phone contact if the author also identifies it as one.
    const wechatLabel = /(?:微信(?:号|ID)?|WeChat(?:\s*ID)?)\s*[:：]?\s*([a-zA-Z][\w-]{5,19}|1[3-9]\d{9})(?![\w-])/gi;
    const wechatNumbers = new Set<number>();
    for (const match of line.matchAll(wechatLabel)) {
      add("wechat", match[1]);
      wechatNumbers.add(match.index! + match[0].length - match[1].length);
    }
    const mobile = /(?:^|[^\w+@/-])((?:\+86[ -]?)?(1[3-9]\d[ -]?\d{4}[ -]?\d{4}))(?![\w/-])/g;
    for (const match of line.matchAll(mobile)) {
      const start = match.index! + match[0].length - match[1].length;
      if (wechatNumbers.has(start)) continue;
      const before = line.slice(0, start);
      const after = line.slice(start + match[1].length);
      const sameWechat = /^\s*[(（]?\s*(?:同微信(?:号)?|微信(?:号)?同号|手机(?:号)?与微信(?:号)?同号)/.test(after)
        || /(?:微信(?:号)?同号|电话微信同号)[）):：\s]*$/.test(before);
      const context = before.split(/[，,。；;]/).pop() ?? "";
      if (!sameWechat && line.trim() !== match[1] && !/电话|手机|联系|咨询|热线|老师/.test(context)) continue;
      add("phone", match[1].replace(/[ -]/g, ""));
      if (sameWechat) add("wechat", match[2].replace(/[ -]/g, ""));
    }
  }
  return actions;
}

export type DetailRichPart =
  | { type: "rich"; nodes: ConferenceDetailRichTextNode[] }
  | { type: "actions"; actions: DetailContactAction[] }
  | { type: "image"; src: string; alt: string; style: string }
  | { type: "preview"; src: string };

function nodeText(node: ConferenceDetailRichTextNode): string {
  if ("text" in node) return node.text;
  if (["br", "img", "code", "pre", "a"].includes(node.name)) return "\n";
  const content = node.children.map(nodeText).join("");
  return ["li", "p", "blockquote"].includes(node.name) ? content + "\n" : content;
}

function nestedImages(node: ConferenceDetailRichTextNode): string[] {
  if ("text" in node) return [];
  if (node.name === "img") return node.attrs.src ? [node.attrs.src] : [];
  return node.children.flatMap(nestedImages);
}

// Keep text around editor-inserted images and preserve more complex structures such as ordered lists.
export function buildDetailRichParts(nodes: ConferenceDetailRichTextNode[]): DetailRichPart[] {
  const parts: DetailRichPart[] = [];
  function addRich(node: ConferenceDetailRichTextNode) {
    const previous = parts[parts.length - 1];
    if (previous?.type === "rich") previous.nodes.push(node);
    else parts.push({ type: "rich", nodes: [node] });
    const actions = findDetailContactActions(nodeText(node));
    if (actions.length) parts.push({ type: "actions", actions });
    for (const src of new Set(nestedImages(node))) parts.push({ type: "preview", src });
  }
  function addImage(node: ConferenceDetailRichTextNode) {
    if ("text" in node || !node.attrs.src) return;
    parts.push({ type: "image", src: node.attrs.src, alt: node.attrs.alt || "详情图片", style: node.attrs.style || "" });
  }
  for (const node of nodes) {
    if (!("text" in node) && node.name === "img") {
      addImage(node);
    } else if (!("text" in node) && node.name === "p" && node.children.some((child) => "name" in child && child.name === "img")) {
      let children: ConferenceDetailRichTextNode[] = [];
      for (const child of node.children) {
        if ("name" in child && child.name === "img") {
          if (children.length) addRich({ ...node, children });
          children = [];
          addImage(child);
        } else children.push(child);
      }
      if (children.length) addRich({ ...node, children });
    } else addRich(node);
  }
  return parts;
}
