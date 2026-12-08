import { ref, watch, type Ref } from "vue";

export function scrollContainer(element: HTMLElement) {
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    if (/(auto|scroll)/.test(getComputedStyle(parent).overflowY)) return parent;
  }
  return null;
}

export function useInvitationChapterNavigation(
  enabled: Ref<boolean>,
  article: Ref<HTMLElement | undefined>,
  nav: Ref<HTMLElement | undefined>,
  anchors: Ref<string[]>,
) {
  const currentChapter = ref("");
  watch([enabled, article, nav, anchors], ([active, root, bar, ids], _, onCleanup) => {
    if (!active || !root || !bar) {
      currentChapter.value = "";
      return;
    }
    // Chapters follow document order, even if the navigation links were reordered.
    const chapters = [...root.querySelectorAll<HTMLElement>(".invitation-module-wrap > section[id]")]
      .filter(section => ids.includes(section.id));
    const container = scrollContainer(bar);
    const scroller = container || window;
    let frame = 0;
    function update() {
      frame = 0;
      if (!bar || !root) return;
      const top = container?.getBoundingClientRect().top || 0;
      const bottom = container ? top + container.clientHeight : window.innerHeight;
      const offset = bar.offsetHeight + 16;
      let id = "";
      for (const chapter of chapters) {
        if (chapter.getBoundingClientRect().top > top + offset) break;
        id = chapter.id;
      }
      if (chapters.length && root.getBoundingClientRect().bottom <= bottom + 1) {
        id = chapters[chapters.length - 1].id;
      }
      if (id === currentChapter.value) return;
      currentChapter.value = id;
      const link = [...bar.querySelectorAll("a")].find(item => item.hash === "#" + id);
      if (!link) return;
      const rect = link.getBoundingClientRect();
      const bounds = bar.getBoundingClientRect();
      if (rect.left < bounds.left || rect.right > bounds.right) {
        bar.scrollLeft += rect.left - bounds.left - (bar.clientWidth - rect.width) / 2;
      }
    }
    const schedule = () => { if (!frame) frame = requestAnimationFrame(update); };
    schedule();
    scroller.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    const resize = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(schedule);
    resize?.observe(root);
    onCleanup(() => {
      scroller.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      resize?.disconnect();
      cancelAnimationFrame(frame);
    });
  }, { flush: "post", immediate: true });

  function jumpToChapter(event: MouseEvent, id: string) {
    if (!enabled.value || !nav.value || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const target = article.value?.querySelector<HTMLElement>("#" + CSS.escape(id));
    if (!target) return;
    event.preventDefault();
    const container = scrollContainer(nav.value);
    const top = container?.getBoundingClientRect().top || 0;
    const gap = getComputedStyle(nav.value).position === "sticky" ? nav.value.offsetHeight + 8 : 8;
    (container || window).scrollBy({top: target.getBoundingClientRect().top - top - gap, behavior:"instant"});
  }
  return { currentChapter, jumpToChapter };
}
