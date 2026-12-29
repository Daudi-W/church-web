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

  // 即使切到「本月」，全歷史逾期提醒仍須看到 11 月那筆超過 35 天未結案的人
  const dec = Report.computeReport(data, { rangeKey: 'month' });
  assert.equal(dec.summary.total, 6);
  assert.equal(dec.stalls.overdueOver35.length, 1);

  // 各區表格所有欄位統一依所選區間統計，保證 逾期 <= 跟進中 <= 分派（不混入 11 月舊案）
  const youthDec = dec.districts.find(d => d.name === '青年區');
  assert.equal(youthDec.total, 1);
  assert.equal(youthDec.active, 1);
  assert.equal(youthDec.stalled, 1, '12 月青年區只應算 12 月那筆逾期，不混入 11 月舊案');
  for (const d of dec.districts) {
    assert.ok(d.stalled <= d.active && d.active <= d.total, `${d.name} 須滿足 逾期 <= 跟進中 <= 分派`);
  }

  // 介面用語全面採用台灣慣用「逾期」，不出現「卡關」或「超期」
  const html = Report.renderReportHtml(dec, { rangeKey: 'month' });
  assert.ok(html.includes('逾期'));
  assert.ok(!html.includes('卡關'));
  assert.ok(!html.includes('超期'));

  // 近 12 個月固定 12 筆，最後一筆是 2026-12
  assert.equal(q4.monthlyTrend.length, 12);
  assert.equal(q4.monthlyTrend[11].ym, '2026-12');
  assert.equal(q4.monthlyTrend[11].total, 6);
  assert.equal(q4.monthlyTrend[11].joined, 1);
});

test('分派超過 35 天仍完全沒填跟進者，歸入「完全沒開始跟進」而非「有跟進未結案」', () => {
  const custom = {
    today: '2026-12-29',
    activeDistricts: ['青年區'],
    records: [
      {
        fillDate: '2026-11-01', assignDate: '2026-11-02', service: '週六青年',
        district: '青年區', leader: '甲組長', group: '光鹽',
        isUnassigned: false, isDirectClosed: false,
        weeksFilled: 0, latestWeekStatus: '', conclusion: '',
        identity: '學生', isChristian: '否', ageGroup: '19–25歲', name: '長拖未動新人'
      },
      {
        fillDate: '2026-11-01', assignDate: '2026-11-02', service: '週六青年',
        district: '青年區', leader: '甲組長', group: '光鹽',
        isUnassigned: false, isDirectClosed: false,
        weeksFilled: 2, latestWeekStatus: '跟進中', conclusion: '',
        identity: '學生', isChristian: '否', ageGroup: '19–25歲', name: '有跟進未結案新人'
      }
    ]
  };
  const r = Report.computeReport(custom, { rangeKey: 'quarter' });
  assert.equal(r.stalls.notStartedOver7.length, 1);
  assert.equal(r.stalls.notStartedOver7[0].name, '長拖未動新人');
  assert.equal(r.stalls.notStartedOver7[0].days, 57);
  assert.equal(r.stalls.overdueOver35.length, 1);
  assert.equal(r.stalls.overdueOver35[0].name, '有跟進未結案新人');
  assert.equal(r.stalls.total, 2);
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

test('含名單版表頭改標示內含姓名；預設版維持不含個資聲明；無逾期時不顯示含名單按鈕', () => {
  const r = Report.computeReport(Report.getPreviewData(), { rangeKey: 'quarter' });
  const plain = Report.renderReportHtml(r, { rangeKey: 'quarter' });
  assert.ok(plain.includes('不含新人姓名、電話等個資'));
  assert.ok(plain.includes('data-report-action="print-names"'));

  const all = new Set(['unassignedOver7', 'notStartedOver7', 'overdueOver35']);
  const named = Report.renderReportHtml(r, { rangeKey: 'quarter', printNames: true, expandedStalls: all });
  assert.ok(named.includes('本報表含逾期新人姓名'));
  assert.ok(!named.includes('不含新人姓名、電話等個資'));
  for (const k of all) for (const it of r.stalls[k]) assert.ok(named.includes(it.name));

  const empty = Report.computeReport({ today: '2026-12-29', activeDistricts: [], records: [] }, { rangeKey: 'month' });
  assert.ok(!Report.renderReportHtml(empty, { rangeKey: 'month' }).includes('print-names'));
});
