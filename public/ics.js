/**
 * RFC 5545 日历 (.ics) 生成器（前后端通用 UMD 模块）
 * 兼容 iOS 原生日历、Android 原生日历，支持 Asia/Shanghai 时区与多档提前响铃
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.WblIcs = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  function escapeIcsText(str) {
    return String(str || '')
      .replace(/\\/g, '\\\\')
      .replace(/;/g, '\\;')
      .replace(/,/g, '\\,')
      .replace(/\r?\n/g, '\\n');
  }

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function toIcsLocalStamp(dateStr, timeStr, addMinutes = 0) {
    const [y, m, d] = dateStr.split('-').map(Number);
    const [hh, mm] = timeStr.split(':').map(Number);
    const dt = new Date(y, m - 1, d, hh, mm + addMinutes, 0);
    return (
      `${dt.getFullYear()}${pad2(dt.getMonth() + 1)}${pad2(dt.getDate())}` +
      `T${pad2(dt.getHours())}${pad2(dt.getMinutes())}${pad2(dt.getSeconds())}`
    );
  }

  function toUtcStamp(date = new Date()) {
    return (
      `${date.getUTCFullYear()}${pad2(date.getUTCMonth() + 1)}${pad2(date.getUTCDate())}` +
      `T${pad2(date.getUTCHours())}${pad2(date.getUTCMinutes())}${pad2(date.getUTCSeconds())}Z`
    );
  }

  function foldLine(line) {
    if (line.length <= 70) return line;
    const parts = [];
    let remaining = line;
    while (remaining.length > 70) {
      parts.push(remaining.slice(0, 70));
      remaining = ' ' + remaining.slice(70);
    }
    parts.push(remaining);
    return parts.join('\r\n');
  }

  function generateIcs(items, options = {}) {
    const rawAlarms = Array.isArray(options.remindMinutes) ? options.remindMinutes : [5, 1];
    const remindMinutes = [
      ...new Set(rawAlarms.map((n) => Math.max(0, Math.min(1440, Number(n) || 0))))
    ].sort((a, b) => b - a);
    if (remindMinutes.length === 0) {
      remindMinutes.push(5);
    }

    const dtStamp = toUtcStamp(new Date());
    const lines = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//JX3 WBL Helper//Mobile H5//CN',
      'CALSCALE:GREGORIAN',
      'METHOD:PUBLISH',
      'X-WR-CALNAME:万宝楼角色开售提醒',
      'X-WR-TIMEZONE:Asia/Shanghai',
      'BEGIN:VTIMEZONE',
      'TZID:Asia/Shanghai',
      'BEGIN:STANDARD',
      'TZOFFSETFROM:+0800',
      'TZOFFSETTO:+0800',
      'TZNAME:CST',
      'DTSTART:19700101T000000',
      'END:STANDARD',
      'END:VTIMEZONE'
    ];

    const validItems = (items || []).filter(
      (item) =>
        item &&
        item.dateStr &&
        item.timeStr &&
        /^\d{4}-\d{2}-\d{2}$/.test(item.dateStr) &&
        /^\d{2}:\d{2}$/.test(item.timeStr)
    );

    for (let i = 0; i < validItems.length; i++) {
      const item = validItems[i];
      const title = item.name ? `【万宝楼】${item.name}` : `【万宝楼】角色 ${item.code}`;
      const detailUrl =
        item.detailUrl ||
        `https://m.seasunwbl.com/jx3/detail.html?goods_type=2&consignment_id=${item.code}`;
      const desc = [
        `角色名称：${item.name || '未命名'}`,
        `商品编号：${item.code}`,
        `时间：${item.dateStr} ${item.timeStr}`,
        `直达链接：${detailUrl}`
      ].join('\n');

      const dtStart = toIcsLocalStamp(item.dateStr, item.timeStr, 0);
      const dtEnd = toIcsLocalStamp(item.dateStr, item.timeStr, 10);
      const uid = `jx3-wbl-${item.code}-${item.dateStr.replace(/-/g, '')}-${item.timeStr.replace(':', '')}-${i}@wbl-helper`;

      lines.push('BEGIN:VEVENT');
      lines.push(`UID:${uid}`);
      lines.push(`DTSTAMP:${dtStamp}`);
      lines.push(`DTSTART;TZID=Asia/Shanghai:${dtStart}`);
      lines.push(`DTEND;TZID=Asia/Shanghai:${dtEnd}`);
      lines.push(foldLine(`SUMMARY:${escapeIcsText(title)}`));
      lines.push(foldLine(`DESCRIPTION:${escapeIcsText(desc)}`));
      lines.push(foldLine(`URL:${detailUrl}`));

      for (const mins of remindMinutes) {
        lines.push('BEGIN:VALARM');
        lines.push('ACTION:DISPLAY');
        lines.push(
          foldLine(
            `DESCRIPTION:${escapeIcsText(
              mins === 0 ? `【准点开售】${title}` : `【提前${mins}分钟】${title}`
            )}`
          )
        );
        lines.push(`TRIGGER:${mins === 0 ? 'PT0M' : `-PT${mins}M`}`);
        lines.push('END:VALARM');
      }

      lines.push('END:VEVENT');
    }

    lines.push('END:VCALENDAR');
    return lines.join('\r\n') + '\r\n';
  }

  return { generateIcs };
});
