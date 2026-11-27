/**
 * 剑网3万宝楼角色清单解析器（前后端通用 UMD 模块）
 * 支持格式示例：
 *   10：58 1439810422265679872
 *   灰刀沉夜刀爹2200
 *   11.21
 *   0：29 1440015355988475904
 *   兔二他山月扇爹888
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.WblParser = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  function normalizeText(str) {
    return String(str || '')
      .replace(/\u3000/g, ' ')
      .replace(/[：]/g, ':')
      .replace(/[．。]/g, '.')
      .replace(/[０-９]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
      .trim();
  }

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function formatDate(d) {
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  }

  function parseBaseDate(baseDateStr) {
    if (baseDateStr && /^\d{4}-\d{2}-\d{2}$/.test(baseDateStr)) {
      const [y, m, d] = baseDateStr.split('-').map(Number);
      return new Date(y, m - 1, d);
    }
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), now.getDate());
  }

  function tryParseDateHeader(line, baseDate) {
    const s = normalizeText(line);
    if (!s) return null;

    if (/^(今天|今日)$/.test(s)) {
      return new Date(baseDate.getFullYear(), baseDate.getMonth(), baseDate.getDate());
    }
    if (/^(明天|明日)$/.test(s)) {
      const d = new Date(baseDate.getFullYear(), baseDate.getMonth(), baseDate.getDate());
      d.setDate(d.getDate() + 1);
      return d;
    }
    if (/^后天$/.test(s)) {
      const d = new Date(baseDate.getFullYear(), baseDate.getMonth(), baseDate.getDate());
      d.setDate(d.getDate() + 2);
      return d;
    }

    let m = s.match(/^(\d{4})[-./年](\d{1,2})[-./月](\d{1,2})[日号]?$/);
    if (m) {
      const year = Number(m[1]);
      const month = Number(m[2]);
      const day = Number(m[3]);
      if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
        return new Date(year, month - 1, day);
      }
    }

    m = s.match(/^(\d{1,2})[-./月](\d{1,2})[日号]?$/);
    if (m) {
      const month = Number(m[1]);
      const day = Number(m[2]);
      if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
        let year = baseDate.getFullYear();
        if (baseDate.getMonth() + 1 >= 11 && month <= 2) {
          year += 1;
        }
        return new Date(year, month - 1, day);
      }
    }

    return null;
  }

  function tryParseCodeLine(line) {
    const s = normalizeText(line);
    if (!s) return null;

    let m = s.match(
      /^(?:(\d{1,2})[-./月](\d{1,2})[日号]?\s+)?(\d{1,2}):(\d{2})(?::(\d{2}))?\s+(\d{17,21})(?:\s+(.+))?$/
    );
    if (m) {
      const hour = Number(m[3]);
      const minute = Number(m[4]);
      const second = m[5] ? Number(m[5]) : 0;
      if (hour <= 23 && minute <= 59 && second <= 59) {
        return {
          inlineMonth: m[1] ? Number(m[1]) : null,
          inlineDay: m[2] ? Number(m[2]) : null,
          hour,
          minute,
          second,
          hasTime: true,
          code: m[6],
          inlineName: m[7] ? m[7].trim() : ''
        };
      }
    }

    m = s.match(/^(\d{17,21})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\s+(.+))?$/);
    if (m) {
      const hour = Number(m[2]);
      const minute = Number(m[3]);
      const second = m[4] ? Number(m[4]) : 0;
      if (hour <= 23 && minute <= 59 && second <= 59) {
        return {
          inlineMonth: null,
          inlineDay: null,
          hour,
          minute,
          second,
          hasTime: true,
          code: m[1],
          inlineName: m[5] ? m[5].trim() : ''
        };
      }
    }

    m = s.match(/^(\d{18,20})(?:\s+(.+))?$/);
    if (m) {
      return {
        inlineMonth: null,
        inlineDay: null,
        hour: null,
        minute: null,
        second: 0,
        hasTime: false,
        code: m[1],
        inlineName: m[2] ? m[2].trim() : ''
      };
    }

    return null;
  }

  function extractPrice(name) {
    const m = String(name || '').match(/(\d+(?:\.\d+)?)\s*(?:r|元|块)?$/i);
    return m ? m[1] : '';
  }

  function parseScheduleText(rawText, options = {}) {
    const baseDate = parseBaseDate(options.baseDate);
    let currentDate = new Date(baseDate.getFullYear(), baseDate.getMonth(), baseDate.getDate());

    const lines = String(rawText || '').split(/\r?\n/);
    const items = [];
    const warnings = [];
    const seenCodes = new Map();

    let pendingItem = null;

    for (let i = 0; i < lines.length; i++) {
      const rawLine = lines[i];
      const line = normalizeText(rawLine);
      if (!line) continue;

      const parsedDate = tryParseDateHeader(line, baseDate);
      if (parsedDate) {
        currentDate = parsedDate;
        pendingItem = null;
        continue;
      }

      const codeInfo = tryParseCodeLine(line);
      if (codeInfo) {
        let itemDate = new Date(
          currentDate.getFullYear(),
          currentDate.getMonth(),
          currentDate.getDate()
        );
        if (codeInfo.inlineMonth && codeInfo.inlineDay) {
          let year = baseDate.getFullYear();
          if (baseDate.getMonth() + 1 >= 11 && codeInfo.inlineMonth <= 2) {
            year += 1;
          }
          itemDate = new Date(year, codeInfo.inlineMonth - 1, codeInfo.inlineDay);
        }

        const dateStr = formatDate(itemDate);
        const timeStr = codeInfo.hasTime ? `${pad2(codeInfo.hour)}:${pad2(codeInfo.minute)}` : '';
        const isoTime = codeInfo.hasTime
          ? `${dateStr}T${pad2(codeInfo.hour)}:${pad2(codeInfo.minute)}:${pad2(codeInfo.second)}+08:00`
          : '';

        const isDuplicate = seenCodes.has(codeInfo.code);
        if (isDuplicate) {
          warnings.push(`第 ${i + 1} 行：编码 ${codeInfo.code} 重复出现`);
        } else {
          seenCodes.set(codeInfo.code, true);
        }

        const item = {
          id: `${codeInfo.code}-${items.length + 1}`,
          code: codeInfo.code,
          name: codeInfo.inlineName || '',
          price: extractPrice(codeInfo.inlineName || ''),
          dateStr,
          timeStr,
          hasTime: codeInfo.hasTime,
          isoTime,
          detailUrl: `https://m.seasunwbl.com/jx3/detail.html?goods_type=2&consignment_id=${codeInfo.code}`,
          duplicate: isDuplicate,
          selected: !isDuplicate,
          lineNumber: i + 1
        };

        items.push(item);
        pendingItem = codeInfo.inlineName ? null : item;
        continue;
      }

      if (pendingItem && !pendingItem.name) {
        pendingItem.name = rawLine.trim();
        pendingItem.price = extractPrice(pendingItem.name);
        pendingItem = null;
        continue;
      }

      warnings.push(`第 ${i + 1} 行未识别，已跳过：「${rawLine.trim().slice(0, 40)}」`);
    }

    return {
      baseDate: formatDate(baseDate),
      count: items.length,
      items,
      warnings
    };
  }

  return {
    parseScheduleText,
    normalizeText,
    tryParseDateHeader,
    tryParseCodeLine
  };
});
