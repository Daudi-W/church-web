const assert = require('node:assert/strict');
const test = require('node:test');
const Report = require('../newcomer-report.js');

test('時間區間計算正確（本月／本季／今年／全部／自訂防呆交換）', () => {
  const today = '2026-12-29';
  assert.equal(Report.resolveRange(today, 'month').start, '2026-12-01');
  assert.equal(Report.resolveRange(today, 'quarter').start, '2026-10-01');
  assert.equal(Report.resolveRange(today, 'year').start, '2026-01-01');
  assert.equal(Report.resolveRange(today, 'all').start, '');
  const swapped = Report.resolveRange(today, 'custom', '2026-12-01', '2026-10-01');
  assert.equal(swapped.start, '2026-10-01');
  assert.equal(swapped.end, '2026-12-01');
});

test('核心統計、結案口徑、互斥即時卡關與各區資料計算正確', () => {
  const data = Report.getPreviewData();
  const q4 = Report.computeReport(data, { rangeKey: 'quarter' });

  // Q4 (10-12月) 共有 13 筆示範資料
  assert.equal(q4.summary.total, 13);
  assert.equal(q4.summary.unassigned, 2);
  assert.equal(q4.summary.directClosed, 1);
  assert.equal(q4.summary.assigned, 10);
  assert.equal(q4.summary.activeAssigned, 3);
  assert.equal(q4.summary.activeAll, 5);
  assert.equal(q4.summary.closed, 8);
  assert.equal(q4.summary.joined, 5);
  assert.equal(q4.summary.joinRateOfClosed, 63); // 5/8 = 62.5 -> 63
  assert.equal(q4.summary.joinRateOfTotal, 38);  // 5/13 = 38.46 -> 38

  // 即時卡關（三組互斥）：
  // 12-14 未分配 = 15 天 > 7（1 人）；12-27 未分配 = 2 天不列入
  assert.equal(q4.stalls.unassignedOver7.length, 1);
  assert.equal(q4.stalls.unassignedOver7[0].days, 15);
  // 12-19 分派未開始 = 10 天 > 7（1 人）
  assert.equal(q4.stalls.notStartedOver7.length, 1);
  assert.equal(q4.stalls.notStartedOver7[0].days, 10);
  // 11-20 分派超過 35 天未結案 = 39 天（1 人）
  assert.equal(q4.stalls.overdueOver35.length, 1);
  assert.equal(q4.stalls.overdueOver35[0].days, 39);
  assert.equal(q4.stalls.total, 3);

  // 即使切到「本月」，即時卡關仍須看到 11 月那筆超過 35 天未結案的人
  const dec = Report.computeReport(data, { rangeKey: 'month' });
  assert.equal(dec.summary.total, 6);
  assert.equal(dec.stalls.overdueOver35.length, 1);

  // 近 12 個月固定 12 筆，最後一筆是 2026-12
  assert.equal(q4.monthlyTrend.length, 12);
  assert.equal(q4.monthlyTrend[11].ym, '2026-12');
  assert.equal(q4.monthlyTrend[11].total, 6);
  assert.equal(q4.monthlyTrend[11].joined, 1);
});

test('動態文字輸出會完整跳脫 HTML，且無資料時顯示友善空狀態', () => {
  const xssData = {
    today: '2026-12-29',
    activeDistricts: ['<img src=x onerror=alert(1)>'],
    records: [{
      fillDate: '2026-12-01', assignDate: '', service: '<script>x</script>',
      district: '', leader: '', group: '', isUnassigned: true, isDirectClosed: false,
      weeksFilled: 0, latestWeekStatus: '', conclusion: '', identity: '', isChristian: '',
      ageGroup: '未填', name: '<b>危險姓名</b>'
    }]
  };
  const r = Report.computeReport(xssData, { rangeKey: 'month' });
  const html = Report.renderReportHtml(r, { rangeKey: 'month', expandedStalls: new Set(['unassignedOver7']) });
  assert.ok(!html.includes('<script>x</script>'));
  assert.ok(!html.includes('<img src=x'));
  assert.ok(!html.includes('<b>危險姓名</b>'));
  assert.ok(html.includes('&lt;b&gt;危險姓名&lt;/b&gt;'));

  const empty = Report.computeReport({ today: '2026-12-29', activeDistricts: [], records: [] }, { rangeKey: 'month' });
  const emptyHtml = Report.renderReportHtml(empty, { rangeKey: 'month' });
  assert.ok(emptyHtml.includes('此區間尚無新人資料'));
  assert.ok(emptyHtml.includes('本報表僅含彙總統計，不含新人姓名、電話等個資'));
});
