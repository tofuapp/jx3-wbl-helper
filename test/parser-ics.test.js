const test = require('node:test');
const assert = require('node:assert/strict');
const { parseScheduleText } = require('../src/parser');
const { generateIcs } = require('../src/ics');

const USER_SAMPLE = `10：58 1439810422265679872
灰刀沉夜刀爹2200
17:19 1439906087297683456
17红他山月扇爹800
17:25 1439908639108042752
茶金瑶池纯蓝咩萝520
11.21
0：29 1440015355988475904
兔二他山月扇爹888
0：51 1440020309247590400
粉3赵云花哥688`;

test('parseScheduleText parses user sample accurately with full-width colons and date headers', () => {
  const res = parseScheduleText(USER_SAMPLE, { baseDate: '2026-11-20' });
  assert.equal(res.count, 5);
  assert.equal(res.warnings.length, 0);

  assert.equal(res.items[0].dateStr, '2026-11-20');
  assert.equal(res.items[0].timeStr, '10:58');
  assert.equal(res.items[0].code, '1439810422265679872');
  assert.equal(res.items[0].name, '灰刀沉夜刀爹2200');
  assert.equal(res.items[0].price, '2200');
  assert.equal(
    res.items[0].detailUrl,
    'https://m.seasunwbl.com/jx3/detail.html?goods_type=2&consignment_id=1439810422265679872'
  );

  assert.equal(res.items[2].dateStr, '2026-11-20');
  assert.equal(res.items[2].timeStr, '17:25');
  assert.equal(res.items[2].name, '茶金瑶池纯蓝咩萝520');

  assert.equal(res.items[3].dateStr, '2026-11-21');
  assert.equal(res.items[3].timeStr, '00:29');
  assert.equal(res.items[3].code, '1440015355988475904');
  assert.equal(res.items[3].name, '兔二他山月扇爹888');

  assert.equal(res.items[4].dateStr, '2026-11-21');
  assert.equal(res.items[4].timeStr, '00:51');
  assert.equal(res.items[4].name, '粉3赵云花哥688');
});

test('parseScheduleText handles duplicate codes, inline names, and year rollover', () => {
  const text = `12.31
23:55 1439810422265679872 跨年刀爹1500
1.01
0:05 1439810422265679872
重复测试号`;
  const res = parseScheduleText(text, { baseDate: '2026-12-30' });
  assert.equal(res.count, 2);
  assert.equal(res.items[0].dateStr, '2026-12-31');
  assert.equal(res.items[0].name, '跨年刀爹1500');
  assert.equal(res.items[1].dateStr, '2027-01-01');
  assert.equal(res.items[1].duplicate, true);
  assert.equal(res.items[1].selected, false);
  assert.equal(res.warnings.length, 1);
});

test('generateIcs outputs valid RFC 5545 calendar with Asia/Shanghai timezone and VALARM triggers', () => {
  const parsed = parseScheduleText(USER_SAMPLE, { baseDate: '2026-11-20' });
  const ics = generateIcs(parsed.items, { remindMinutes: [5, 1, 0] });

  assert.match(ics, /^BEGIN:VCALENDAR\r\n/);
  assert.match(ics, /TZID:Asia\/Shanghai/);
  assert.match(ics, /DTSTART;TZID=Asia\/Shanghai:20261120T105800/);
  assert.match(ics, /DTSTART;TZID=Asia\/Shanghai:20261121T002900/);
  assert.match(ics, /SUMMARY:【万宝楼】灰刀沉夜刀爹2200/);
  assert.match(ics, /TRIGGER:-PT5M/);
  assert.match(ics, /TRIGGER:-PT1M/);
  assert.match(ics, /TRIGGER:PT0M/);
  assert.match(ics, /END:VCALENDAR\r\n$/);

  const eventCount = (ics.match(/BEGIN:VEVENT/g) || []).length;
  assert.equal(eventCount, 5);
});
