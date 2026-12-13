function sessionRecordLog() {
  const session = sess(),
    mode = db.mode === "demo" ? "预演" : "现场";
  const saved = db[db.mode]?.[db.sid]?.records;
  const rows = (Array.isArray(saved) ? saved : []).map((record, i, all) => ({
    ...record,
    pause: Math.max(0, record.end - record.start - record.elapsed),
    gap: i
      ? record.start -
        all[i - 1].end +
        (Date.parse(record.date || session.date) - Date.parse(all[i - 1].date || session.date)) / 1000
      : null,
    delta: record.elapsed - record.target,
  }));
  return { session, mode, rows };
}

function openRecords() {
  const { session, mode, rows } = sessionRecordLog();
  const at = (t) => {
    const days = Math.floor(t / 86400);
    return (days === 1 ? "次日 " : days > 1 ? "第 " + (days + 1) + " 天 " : "") + clock(t, true);
  };
  const total = (key) => duration(rows.reduce((n, row) => n + row[key], 0));
  const list = rows
    .map((r, i) => {
      const diff = r.delta === 0 ? "准时" : (r.delta > 0 ? "超时 " : "节余 ") + duration(r.delta);
      const gap = r.gap === null ? "转场 —" : (r.gap < 0 ? "重叠 " : "转场 ") + duration(r.gap);
      return `<li>
      <div class="rec-who"><strong>${i + 1}. ${esc(r.speaker || r.title)}</strong>${r.speaker ? "<small>" + esc(r.title) + "</small>" : ""}</div>
      <div><small>计划 ${at(r.planned)}</small><span>时长 ${duration(r.length)}</span></div>
      <div>${r.date && r.date !== session.date ? "<small>" + esc(r.date) + "</small>" : ""}<small>开始 ${at(r.start)}</small><span>结束 ${at(r.end)}</span></div>
      <div><small>分配 ${duration(r.target)}</small><strong>实讲 ${duration(r.elapsed)}</strong></div>
      <div><small>暂停 ${duration(r.pause)}</small><span>${gap}</span></div>
      <strong class="rec-result${r.delta > 0 ? " rec-over" : ""}">${diff}</strong>
    </li>`;
    })
    .join("");
  mini(
    mode + "计时记录",
    `<section class="rec-panel">
    <div class="row wrap"><strong class="stretch">${esc(session.date)}　${esc(session.name)}</strong>
      ${btn("exportRecords", "导出本场 CSV", "primary", rows.length ? "" : "disabled")}
    </div>
    ${
      rows.length
        ? `<div class="rec-totals">
      <span>已记录 <b>${rows.length} 次</b></span><span>实讲合计 <b>${total("elapsed")}</b></span>
      <span>暂停合计 <b>${total("pause")}</b></span><span>超时 <b>${rows.filter((r) => r.delta > 0).length} 次</b></span>
    </div>
    <ol tabindex="0" aria-label="按结束顺序排列的计时记录">${list}</ol>
    <small>超时按本次分配时长计算。转场为上一项结束至本项开始的间隔，含议程空档。时间均为北京时间。</small>`
        : "<p>本场还没有已结束的计时记录。</p>"
    }
  </section>`,
  );
}

function downloadRecords() {
  const { session, mode, rows } = sessionRecordLog();
  if (!rows.length) return notify("本场暂无计时记录");
  const at = (t, date = session.date) =>
    new Date(Date.parse(date + "T00:00:00Z") + Math.floor(t / 86400) * 86400000).toISOString().slice(0, 10) +
    " " +
    clock(t, true);
  const header = [
    "模式",
    "日期",
    "场次",
    "序号",
    "嘉宾",
    "环节",
    "计划开始",
    "计划结束",
    "计划时长（秒）",
    "本次分配（秒）",
    "实际开始",
    "实际结束",
    "实讲（秒）",
    "暂停（秒）",
    "超时（秒）",
    "节余（秒）",
    "与上项转场（秒）",
    "与上项重叠（秒）",
  ];
  const data = rows.map((r, i) => [
    mode,
    session.date,
    session.name,
    i + 1,
    r.speaker,
    r.title,
    at(r.planned),
    at(r.planned + r.length),
    r.length,
    r.target,
    at(r.start, r.date),
    at(r.end, r.date),
    r.elapsed,
    r.pause,
    Math.max(0, r.delta),
    Math.max(0, -r.delta),
    r.gap === null ? "" : Math.max(0, r.gap),
    r.gap === null ? "" : Math.max(0, -r.gap),
  ]);
  const cell = (value) => {
    let text = String(value ?? "").replace(/[\x00-\x1f\x7f\u2028\u2029]/g, " ");
    if (/^[\s\u200b-\u200f\u202a-\u202e\u2060-\u206f]*[=+@＝＋－＠-]/u.test(text)) text = "'" + text;
    return '"' + text.replace(/"/g, '""') + '"';
  };
  const csv = [header, ...data].map((row) => row.map(cell).join(",")).join("\r\n");
  const name = session.name.replace(/[\\/:*?"<>|\x00-\x1f]/g, "_").slice(0, 48);
  download(
    "\ufeff" + csv + "\r\n",
    "text/csv;charset=utf-8",
    session.date + "-" + name + "-" + mode + "计时记录.csv",
  );
}
