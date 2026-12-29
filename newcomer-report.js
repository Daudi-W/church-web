/* 新人跟進統計報表 — 計算與渲染（僅供全職同工／區牧總覽使用）
 * 純前端計算＋無外部圖表套件，確保離線列印／存 PDF 清晰且無個資外流。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.NewcomerReport = factory();
  }
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var CONCLUSION_ORDER = ['加入小組', '聯絡不上', '不跟進', '轉介其他分堂', '其他'];
  var AGE_ORDER = ['18歲以下', '19–25歲', '26–35歲', '36–50歲', '51歲以上', '未填'];

  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function parseYmdToUtcMs(ymd) {
    if (!ymd || typeof ymd !== 'string') return NaN;
    var m = ymd.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return NaN;
    return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  }

  function daysBetween(startYmd, endYmd) {
    var s = parseYmdToUtcMs(startYmd);
    var e = parseYmdToUtcMs(endYmd);
    if (isNaN(s) || isNaN(e)) return null;
    return Math.floor((e - s) / 86400000);
  }

  function formatDisplayDate(ymd) {
    return ymd ? String(ymd).replace(/-/g, '/') : '';
  }

  function pad2(n) {
    return (n < 10 ? '0' : '') + n;
  }

  function resolveRange(todayYmd, rangeKey, customStart, customEnd) {
    var fallbackToday = todayYmd && /^\d{4}-\d{2}-\d{2}$/.test(todayYmd) ? todayYmd : '2026-01-01';
    var parts = fallbackToday.split('-').map(Number);
    var y = parts[0], m = parts[1];

    if (rangeKey === 'month') {
      var mStart = y + '-' + pad2(m) + '-01';
      return {
        key: 'month',
        start: mStart,
        end: fallbackToday,
        label: '本月（' + formatDisplayDate(mStart) + ' – ' + formatDisplayDate(fallbackToday) + '）'
      };
    }
    if (rangeKey === 'year') {
      var yStart = y + '-01-01';
      return {
        key: 'year',
        start: yStart,
        end: fallbackToday,
        label: y + ' 年（' + formatDisplayDate(yStart) + ' – ' + formatDisplayDate(fallbackToday) + '）'
      };
    }
    if (rangeKey === 'all') {
      return { key: 'all', start: '', end: '', label: '全部歷史紀錄' };
    }
    if (rangeKey === 'custom') {
      var s = customStart && /^\d{4}-\d{2}-\d{2}$/.test(customStart) ? customStart : '';
      var e = customEnd && /^\d{4}-\d{2}-\d{2}$/.test(customEnd) ? customEnd : '';
      if (s && e && s > e) { var tmp = s; s = e; e = tmp; }
      var cLabel = (s || e)
        ? (formatDisplayDate(s || '最早') + ' – ' + formatDisplayDate(e || '最新'))
        : '自訂區間（全部）';
      return { key: 'custom', start: s, end: e, label: cLabel };
    }
    // 預設：本季
    var qIndex = Math.floor((m - 1) / 3);
    var qStartMonth = qIndex * 3 + 1;
    var qStart = y + '-' + pad2(qStartMonth) + '-01';
    return {
      key: 'quarter',
      start: qStart,
      end: fallbackToday,
      label: y + ' Q' + (qIndex + 1) + '（' + formatDisplayDate(qStart) + ' – ' + formatDisplayDate(fallbackToday) + '）'
    };
  }

  function isRecordClosed(r) {
    return Boolean(r.conclusion) || Boolean(r.isDirectClosed);
  }

  function effectiveDate(r) {
    return r.fillDate || r.assignDate || '';
  }

  function inRange(ymd, range) {
    if (range.key === 'all') return true;
    if (!range.start && !range.end) return true;
    if (!ymd) return false;
    if (range.start && ymd < range.start) return false;
    if (range.end && ymd > range.end) return false;
    return true;
  }

  function pct(part, whole) {
    if (!whole || whole <= 0) return null;
    return Math.round((part / whole) * 100);
  }

  function groupProfile(records, getKey, fixedOrder) {
    var map = {};
    records.forEach(function (r) {
      var k = String(getKey(r) || '').trim() || '未填';
      if (!map[k]) map[k] = { label: k, count: 0, joined: 0 };
      map[k].count += 1;
      if (r.conclusion === '加入小組') map[k].joined += 1;
    });
    var list;
    if (fixedOrder) {
      list = [];
      fixedOrder.forEach(function (k) {
        if (map[k]) list.push(map[k]);
      });
      Object.keys(map).forEach(function (k) {
        if (fixedOrder.indexOf(k) === -1) list.push(map[k]);
      });
    } else {
      list = Object.keys(map).map(function (k) { return map[k]; }).sort(function (a, b) {
        if (a.label === '未填') return 1;
        if (b.label === '未填') return -1;
        return b.count - a.count || a.label.localeCompare(b.label, 'zh-Hant');
      });
    }
    var total = records.length;
    return list.map(function (item) {
      return {
        label: item.label,
        count: item.count,
        joined: item.joined,
        pct: pct(item.count, total) || 0
      };
    });
  }

  function buildMonthlyTrend(allRecords, todayYmd) {
    var parts = (todayYmd || '2026-01-01').split('-').map(Number);
    var endY = parts[0], endM = parts[1];
    var months = [];
    var byYm = {};
    for (var i = 11; i >= 0; i--) {
      var d = new Date(Date.UTC(endY, endM - 1 - i, 1));
      var yy = d.getUTCFullYear();
      var mm = d.getUTCMonth() + 1;
      var ym = yy + '-' + pad2(mm);
      var slot = { ym: ym, year: yy, month: mm, label: mm + '月', total: 0, joined: 0, closed: 0 };
      months.push(slot);
      byYm[ym] = slot;
    }
    allRecords.forEach(function (r) {
      var ymd = effectiveDate(r);
      if (!ymd || ymd.length < 7) return;
      var slot = byYm[ymd.slice(0, 7)];
      if (!slot) return;
      slot.total += 1;
      if (isRecordClosed(r)) slot.closed += 1;
      if (r.conclusion === '加入小組') slot.joined += 1;
    });
    return months;
  }

  function computeReport(data, opts) {
    opts = opts || {};
    var today = (data && data.today) || '2026-01-01';
    var allRecords = Array.isArray(data && data.records) ? data.records : [];
    var activeDistricts = Array.isArray(data && data.activeDistricts) ? data.activeDistricts : [];
    var range = resolveRange(today, opts.rangeKey || 'quarter', opts.customStart, opts.customEnd);

    // 1. 期間內篩選
    var undatedExcluded = 0;
    var scoped = [];
    allRecords.forEach(function (r) {
      var ymd = effectiveDate(r);
      if (!ymd && range.key !== 'all' && (range.start || range.end)) {
        undatedExcluded += 1;
        return;
      }
      if (inRange(ymd, range)) scoped.push(r);
    });

    // 2. 期間摘要統計
    var total = scoped.length;
    var unassigned = 0;
    var directClosed = 0;
    var activeAssigned = 0;
    var closed = 0;
    var joined = 0;
    var activeProgress = { notStarted: 0, inProgress: 0, readyToClose: 0 };
    var conclusionMap = {};

    scoped.forEach(function (r) {
      var isClosed = isRecordClosed(r);
      if (r.isDirectClosed) directClosed += 1;
      if (isClosed) {
        closed += 1;
        var reason = r.conclusion || '未填原因';
        conclusionMap[reason] = (conclusionMap[reason] || 0) + 1;
        if (reason === '加入小組') joined += 1;
      } else if (r.isUnassigned) {
        unassigned += 1;
      } else {
        activeAssigned += 1;
        var wf = Number(r.weeksFilled) || 0;
        if (wf <= 0) activeProgress.notStarted += 1;
        else if (wf >= 4) activeProgress.readyToClose += 1;
        else activeProgress.inProgress += 1;
      }
    });

    var conclusionBreakdown = [];
    CONCLUSION_ORDER.forEach(function (label) {
      var count = conclusionMap[label] || 0;
      conclusionBreakdown.push({ label: label, count: count, pctOfClosed: pct(count, closed) });
    });
    Object.keys(conclusionMap).forEach(function (label) {
      if (CONCLUSION_ORDER.indexOf(label) === -1) {
        conclusionBreakdown.push({ label: label, count: conclusionMap[label], pctOfClosed: pct(conclusionMap[label], closed) });
      }
    });

    // 3. 即時卡關（不限區間，掃描全部未結案紀錄，三組互斥不重複計算）
    var stalls = {
      unassignedOver7: [],
      notStartedOver7: [],
      overdueOver35: []
    };
    var liveStalledByDistrict = {};

    allRecords.forEach(function (r) {
      if (isRecordClosed(r)) return;
      if (r.isUnassigned) {
        var dUn = daysBetween(r.fillDate, today);
        if (dUn !== null && dUn > 7) {
          stalls.unassignedOver7.push({
            name: r.name || '（未填姓名）',
            leader: '',
            district: '未分配',
            date: r.fillDate,
            days: dUn,
            weeksFilled: 0
          });
        }
        return;
      }
      var refDate = r.assignDate || r.fillDate;
      var dAs = daysBetween(refDate, today);
      if (dAs === null) return;
      var distKey = r.district || '未歸區';
      var wf = Number(r.weeksFilled) || 0;
      if (wf === 0 && dAs > 7) {
        stalls.notStartedOver7.push({
          name: r.name || '（未填姓名）',
          leader: r.leader || '',
          district: distKey,
          date: refDate,
          days: dAs,
          weeksFilled: 0
        });
        liveStalledByDistrict[distKey] = (liveStalledByDistrict[distKey] || 0) + 1;
      } else if (wf > 0 && dAs > 35) {
        stalls.overdueOver35.push({
          name: r.name || '（未填姓名）',
          leader: r.leader || '',
          district: distKey,
          date: refDate,
          days: dAs,
          weeksFilled: wf
        });
        liveStalledByDistrict[distKey] = (liveStalledByDistrict[distKey] || 0) + 1;
      }
    });

    ['unassignedOver7', 'notStartedOver7', 'overdueOver35'].forEach(function (k) {
      stalls[k].sort(function (a, b) { return b.days - a.days; });
    });
    stalls.total = stalls.unassignedOver7.length + stalls.notStartedOver7.length + stalls.overdueOver35.length;

    // 4. 各區統計（全部欄位皆依所選區間統計，確保 分派 >= 跟進中 >= 逾期）
    var districtMap = {};
    activeDistricts.forEach(function (dName) {
      if (!dName) return;
      districtMap[dName] = { name: dName, total: 0, active: 0, closed: 0, joined: 0, stalled: 0 };
    });

    scoped.forEach(function (r) {
      if (r.isUnassigned || r.isDirectClosed) return;
      var dName = r.district || '未歸區';
      if (!districtMap[dName]) {
        districtMap[dName] = { name: dName, total: 0, active: 0, closed: 0, joined: 0, stalled: 0 };
      }
      var bucket = districtMap[dName];
      bucket.total += 1;
      if (isRecordClosed(r)) {
        bucket.closed += 1;
        if (r.conclusion === '加入小組') bucket.joined += 1;
      } else {
        bucket.active += 1;
        var refD = r.assignDate || r.fillDate;
        var daysElapsed = daysBetween(refD, today);
        var wfCnt = Number(r.weeksFilled) || 0;
        if (daysElapsed !== null && ((wfCnt === 0 && daysElapsed > 7) || (wfCnt > 0 && daysElapsed > 35))) {
          bucket.stalled += 1;
        }
      }
    });

    var districts = Object.keys(districtMap).map(function (k) {
      var b = districtMap[k];
      b.joinRateOfClosed = pct(b.joined, b.closed);
      return b;
    }).sort(function (a, b) {
      if (a.name === '未歸區') return 1;
      if (b.name === '未歸區') return -1;
      return b.total - a.total || b.stalled - a.stalled || a.name.localeCompare(b.name, 'zh-Hant');
    });

    // 5. 近 12 個月趨勢與新人輪廓
    var monthlyTrend = buildMonthlyTrend(allRecords, today);
    var profiles = {
      service: groupProfile(scoped, function (r) { return r.service; }),
      isChristian: groupProfile(scoped, function (r) {
        var v = String(r.isChristian || '').trim();
        if (!v) return '未填';
        if (v === '是' || v === '基督徒') return '基督徒';
        if (v === '否' || v === '非基督徒' || v === '慕道友') return '非基督徒／慕道友';
        return v;
      }),
      ageGroup: groupProfile(scoped, function (r) { return r.ageGroup; }, AGE_ORDER),
      identity: groupProfile(scoped, function (r) { return r.identity; })
    };

    return {
      today: today,
      range: range,
      undatedExcluded: undatedExcluded,
      summary: {
        total: total,
        assigned: total - unassigned - directClosed,
        unassigned: unassigned,
        directClosed: directClosed,
        activeAssigned: activeAssigned,
        activeAll: activeAssigned + unassigned,
        closed: closed,
        joined: joined,
        joinRateOfClosed: pct(joined, closed),
        joinRateOfTotal: pct(joined, total)
      },
      activeProgress: activeProgress,
      conclusionBreakdown: conclusionBreakdown,
      stalls: stalls,
      monthlyTrend: monthlyTrend,
      districts: districts,
      profiles: profiles
    };
  }

  function renderMonthlySvg(months) {
    var maxVal = 0;
    months.forEach(function (m) {
      if (m.total > maxVal) maxVal = m.total;
    });
    if (maxVal === 0) {
      return '<div class="report-empty-inline">近 12 個月尚無新人紀錄</div>';
    }
    var w = 600, h = 208;
    var padL = 10, padR = 10, padT = 26, padB = 38;
    var chartW = w - padL - padR;
    var chartH = h - padT - padB;
    var step = chartW / months.length;
    var barW = Math.min(18, Math.floor(step * 0.34));
    var gap = 3;

    var parts = [
      '<svg class="report-trend-svg" viewBox="0 0 ' + w + ' ' + h + '" role="img" aria-label="近 12 個月新來與進小組人數趨勢">',
      '<line x1="' + padL + '" y1="' + (padT + chartH) + '" x2="' + (w - padR) + '" y2="' + (padT + chartH) + '" stroke="#e3e9ef" stroke-width="1"/>'
    ];

    months.forEach(function (m, idx) {
      var cx = padL + step * idx + step / 2;
      var totalH = m.total > 0 ? Math.max(4, Math.round((m.total / maxVal) * chartH)) : 0;
      var joinH = m.joined > 0 ? Math.max(4, Math.round((m.joined / maxVal) * chartH)) : 0;
      var xTotal = cx - barW - gap / 2;
      var xJoin = cx + gap / 2;
      var yTotal = padT + chartH - totalH;
      var yJoin = padT + chartH - joinH;

      if (totalH > 0) {
        parts.push('<rect x="' + xTotal + '" y="' + yTotal + '" width="' + barW + '" height="' + totalH + '" rx="4" fill="#9FE1CB"/>');
        parts.push('<text x="' + (xTotal + barW / 2) + '" y="' + (yTotal - 5) + '" text-anchor="middle" font-size="13" font-weight="700" fill="#34465a">' + m.total + '</text>');
      }
      if (joinH > 0) {
        parts.push('<rect x="' + xJoin + '" y="' + yJoin + '" width="' + barW + '" height="' + joinH + '" rx="4" fill="#0F6E56"/>');
        parts.push('<text x="' + (xJoin + barW / 2) + '" y="' + (yJoin - 5) + '" text-anchor="middle" font-size="13" font-weight="700" fill="#0F6E56">' + m.joined + '</text>');
      }

      var showYear = idx === 0 || m.month === 1;
      parts.push('<text x="' + cx + '" y="' + (padT + chartH + 18) + '" text-anchor="middle" font-size="13" fill="#6b7a8d">' + esc(m.label) + '</text>');
      if (showYear) {
        parts.push('<text x="' + cx + '" y="' + (padT + chartH + 34) + '" text-anchor="middle" font-size="13" fill="#9aa7b4">' + m.year + '</text>');
      }
    });

    parts.push('</svg>');
    return parts.join('');
  }

  function renderProfileBlock(title, items) {
    if (!items || !items.length) return '';
    var rows = items.map(function (it) {
      var joinText = it.joined > 0 ? '進小組 ' + it.joined + ' 人' : '—';
      return '<div class="report-bar-row">' +
        '<div class="report-bar-head">' +
          '<span class="report-bar-label">' + esc(it.label) + '</span>' +
          '<span class="report-bar-nums"><strong class="tnum">' + it.count + ' 人</strong>（' + it.pct + '%）<span class="report-bar-sub">・' + joinText + '</span></span>' +
        '</div>' +
        '<div class="report-bar-track"><div class="report-bar-fill is-soft" style="width:' + it.pct + '%"></div></div>' +
      '</div>';
    }).join('');
    return '<div class="report-profile-group">' +
      '<h4 class="report-subhead">' + esc(title) + '</h4>' +
      rows +
    '</div>';
  }

  function renderStallRow(key, title, desc, items, severity, expandedSet) {
    var count = items.length;
    var isOpen = expandedSet && expandedSet.has(key);
    var badgeClass = count === 0 ? 'report-tag-done' : (severity === 'danger' ? 'report-badge-danger' : 'report-badge-warn');
    var badgeText = count === 0 ? '0 人' : count + ' 人';

    var detailHtml = '';
    if (count > 0 && isOpen) {
      detailHtml = '<div class="report-stall-detail-wrap">' +
        items.map(function (it) {
          var metaParts = [];
          if (it.district && it.district !== '未分配') metaParts.push(it.district);
          if (it.leader) metaParts.push('小組長：' + it.leader);
          if (it.date) metaParts.push('起算日 ' + formatDisplayDate(it.date));
          if (key === 'overdueOver35') metaParts.push('已回報 ' + it.weeksFilled + '/4 週');
          return '<div class="report-stall-item">' +
            '<div class="report-stall-item-main">' +
              '<div class="report-stall-name">' + esc(it.name) + '</div>' +
              '<div class="report-stall-meta">' + esc(metaParts.join('・')) + '</div>' +
            '</div>' +
            '<div class="report-stall-days tnum">已 ' + it.days + ' 天</div>' +
          '</div>';
        }).join('') +
      '</div>';
    }

    return '<div class="report-stall-row">' +
      '<div class="report-stall-top">' +
        '<div class="report-stall-info">' +
          '<div class="report-stall-title">' + esc(title) + '</div>' +
          '<div class="report-stall-desc">' + esc(desc) + '</div>' +
        '</div>' +
        '<div class="report-stall-right">' +
          '<span class="' + badgeClass + ' tnum nw">' + badgeText + '</span>' +
          (count > 0
            ? '<button type="button" class="report-stall-toggle nw" data-stall-toggle="' + esc(key) + '" aria-expanded="' + (isOpen ? 'true' : 'false') + '">' +
                (isOpen ? '收合名單' : '查看名單') +
              '</button>'
            : '') +
        '</div>' +
      '</div>' +
      detailHtml +
    '</div>';
  }

  function renderReportHtml(report, state) {
    state = state || {};
    var rangeKey = (state.rangeKey) || report.range.key;
    var s = report.summary;
    var expandedStalls = state.expandedStalls || new Set();

    var rangeBtns = [
      { key: 'month', label: '本月' },
      { key: 'quarter', label: '本季' },
      { key: 'year', label: '今年' },
      { key: 'all', label: '全部' },
      { key: 'custom', label: '自訂' }
    ].map(function (b) {
      return '<button type="button" class="report-range-btn' + (rangeKey === b.key ? ' active' : '') + '" data-report-range="' + b.key + '">' + b.label + '</button>';
    }).join('');

    var customInputs = rangeKey === 'custom'
      ? '<div class="report-custom-row">' +
          '<label class="report-date-field"><span>開始日期</span><input type="date" data-report-custom="start" value="' + esc(state.customStart || report.range.start || '') + '"></label>' +
          '<label class="report-date-field"><span>結束日期</span><input type="date" data-report-custom="end" value="' + esc(state.customEnd || report.range.end || report.today) + '"></label>' +
        '</div>'
      : '';

    var rateText = s.joinRateOfClosed === null ? '—' : s.joinRateOfClosed + '%';
    var rateSub = s.closed > 0
      ? '<span class="nw">以已結案 ' + s.closed + ' 人計</span>' + (s.joinRateOfTotal !== null ? '・<span class="nw">佔新來 ' + s.joinRateOfTotal + '%</span>' : '')
      : '此區間尚無已結案紀錄';

    // 結案原因分布
    var conclusionRows = s.closed === 0
      ? '<div class="report-empty-inline">此區間尚無已結案紀錄</div>'
      : report.conclusionBreakdown.filter(function (c) { return c.count > 0 || CONCLUSION_ORDER.indexOf(c.label) !== -1; }).map(function (c) {
          var p = c.pctOfClosed || 0;
          var fillClass = c.label === '加入小組' ? 'is-primary'
            : (c.label === '聯絡不上' ? 'is-danger' : 'is-neutral');
          return '<div class="report-bar-row">' +
            '<div class="report-bar-head">' +
              '<span class="report-bar-label">' + esc(c.label) + '</span>' +
              '<span class="report-bar-nums tnum"><strong>' + c.count + ' 人</strong>（' + p + '%）</span>' +
            '</div>' +
            '<div class="report-bar-track"><div class="report-bar-fill ' + fillClass + '" style="width:' + p + '%"></div></div>' +
          '</div>';
        }).join('');

    // 各區表格
    var districtRows = report.districts.length === 0
      ? '<div class="report-empty-inline">此區間尚無分區資料</div>'
      : '<div class="report-district-list">' +
          '<div class="report-district-head">' +
            '<span class="nw">區別</span>' +
            '<span class="tnum-r nw">分派</span>' +
            '<span class="tnum-r nw">跟進中</span>' +
            '<span class="tnum-r nw">進小組</span>' +
            '<span class="tnum-r nw">逾期</span>' +
          '</div>' +
          report.districts.map(function (d) {
            var joinLabel = d.closed > 0
              ? '<span class="nw">' + d.joined + ' <span class="report-muted-sm">(' + d.joinRateOfClosed + '%)</span></span>'
              : '<span class="nw">' + (d.joined > 0 ? String(d.joined) : '0') + '</span>';
            var stallBadge = d.stalled > 0
              ? '<span class="report-badge-warn tnum nw">' + d.stalled + '</span>'
              : '<span class="report-tag-done tnum nw">0</span>';
            return '<div class="report-district-row">' +
              '<span class="report-district-name nw">' + esc(d.name) + '</span>' +
              '<span class="tnum-r">' + d.total + '</span>' +
              '<span class="tnum-r">' + d.active + '</span>' +
              '<span class="tnum-r">' + joinLabel + '</span>' +
              '<span class="tnum-r">' + stallBadge + '</span>' +
            '</div>';
          }).join('') +
        '</div>';

    var undatedNote = report.undatedExcluded > 0
      ? '<p class="report-footnote">另有 ' + report.undatedExcluded + ' 筆舊紀錄未填寫日期，未納入時間區間篩選（切到「全部」可查看）。</p>'
      : '';

    return '' +
      // 列印專用表頭（螢幕上隱藏，列印／存 PDF 顯示）
      '<div class="report-print-header">' +
        '<h1>桃園旌旗教會・新人跟進統計報表</h1>' +
        '<p>統計區間：' + esc(report.range.label) + '｜製表日期：' + esc(formatDisplayDate(report.today)) + '</p>' +
        (state.printNames
          ? '<p class="report-print-privacy is-names">本報表含逾期新人姓名，僅供全職同工跟進使用，請勿轉傳。</p>'
          : '<p class="report-print-privacy">本報表僅含彙總統計，不含新人姓名、電話等個資，可直接用於領袖會議。</p>') +
      '</div>' +

      // 頂部工具列與時間切換（列印時隱藏）
      '<div class="report-card report-controls-card">' +
        '<div class="report-toolbar">' +
          '<div class="report-period-info">' +
            '<div class="report-period-title"><i class="ti ti-calendar-stats"></i> 統計區間</div>' +
            '<div class="report-period-sub">' + esc(report.range.label) + '</div>' +
          '</div>' +
          '<div class="report-actions">' +
            '<button type="button" class="report-btn-secondary" data-report-action="refresh"><i class="ti ti-refresh"></i> 重新整理</button>' +
            '<button type="button" class="report-btn-primary" data-report-action="print"><i class="ti ti-printer"></i> 列印／存 PDF</button>' +
          '</div>' +
        '</div>' +
        '<div class="report-period-bar" role="group" aria-label="選擇統計區間">' + rangeBtns + '</div>' +
        customInputs +
        undatedNote +
      '</div>' +

      // 區塊 1：關鍵 KPI（一張卡一個焦點）
      '<div class="report-kpi-grid">' +
        '<div class="report-kpi-card">' +
          '<div class="report-kpi-top"><span class="report-kpi-label nw">新來人數</span><span class="report-tag-done nw">已分派 ' + s.assigned + '</span></div>' +
          '<div class="report-kpi-value tnum">' + s.total + '<span class="report-kpi-unit">人</span></div>' +
          '<div class="report-kpi-sub"><span class="nw">待分配 ' + s.unassigned + '</span>・<span class="nw">直接結案 ' + s.directClosed + '</span></div>' +
        '</div>' +
        '<div class="report-kpi-card is-highlight">' +
          '<div class="report-kpi-top"><span class="report-kpi-label nw">進小組率</span><span class="report-tag-primary nw">' + s.joined + ' 人進小組</span></div>' +
          '<div class="report-kpi-value is-primary tnum">' + rateText + '</div>' +
          '<div class="report-kpi-sub">' + rateSub + '</div>' +
        '</div>' +
        '<div class="report-kpi-card">' +
          '<div class="report-kpi-top"><span class="report-kpi-label nw">跟進中</span><span class="report-tag-done nw">未填進度 ' + report.activeProgress.notStarted + '</span></div>' +
          '<div class="report-kpi-value is-warn tnum">' + s.activeAll + '<span class="report-kpi-unit">人</span></div>' +
          '<div class="report-kpi-sub"><span class="nw">已分派 ' + s.activeAssigned + '</span>・<span class="nw">滿四週 ' + report.activeProgress.readyToClose + '</span></div>' +
        '</div>' +
        '<div class="report-kpi-card">' +
          '<div class="report-kpi-top"><span class="report-kpi-label nw">已結案</span><span class="report-tag-done nw">直接結案 ' + s.directClosed + '</span></div>' +
          '<div class="report-kpi-value tnum">' + s.closed + '<span class="report-kpi-unit">人</span></div>' +
          '<div class="report-kpi-sub"><span class="nw">佔此區間新來 ' + (s.total > 0 ? Math.round((s.closed / s.total) * 100) + '%' : '—') + '</span></div>' +
        '</div>' +
      '</div>' +

      // 區塊 2：目前所有逾期未結案（含更早以前的舊案，不限區間）
      '<section class="report-card">' +
        '<div class="report-section-head">' +
          '<div><h3><i class="ti ti-alert-circle"></i> 目前所有逾期未結案（含更早以前的舊案）</h3><p class="report-section-sub">不管上方選哪段時間，只要至今還沒結案且逾期都會列在這裡，避免舊案被遺漏</p></div>' +
          '<span class="' + (report.stalls.total > 0 ? 'report-badge-warn' : 'report-tag-done') + ' tnum nw">歷來共 ' + report.stalls.total + ' 人</span>' +
        '</div>' +
        '<div class="report-stall-list">' +
          renderStallRow('unassignedOver7', '待分配逾期（超過 7 天）', '填表後超過一週尚未指派小組長', report.stalls.unassignedOver7, 'danger', expandedStalls) +
          renderStallRow('notStartedOver7', '完全沒開始跟進（分派超過 7 天）', '已指派超過一週，第 1–4 週回報皆空白', report.stalls.notStartedOver7, 'warn', expandedStalls) +
          renderStallRow('overdueOver35', '有跟進但逾期未結案（超過 5 週）', '已填寫週回報，但指派超過 35 天仍未結案', report.stalls.overdueOver35, 'warn', expandedStalls) +
        '</div>' +
        (report.stalls.total > 0
          ? '<div class="report-names-export report-screen-only">' +
              '<button type="button" class="report-btn-secondary" data-report-action="print-names"><i class="ti ti-printer"></i> 存 PDF（含名單）</button>' +
              '<p class="report-footnote">會自動展開三份名單，僅供全職同工使用。最上方的「列印／存 PDF」不含姓名。</p>' +
            '</div>'
          : '') +
      '</section>' +

      // 區塊 3：結案去向分布
      '<section class="report-card">' +
        '<div class="report-section-head">' +
          '<div><h3><i class="ti ti-chart-bar"></i> 結案去向分布</h3><p class="report-section-sub">此區間已結案共 ' + s.closed + ' 人（含未指派直接結案 ' + s.directClosed + ' 人）</p></div>' +
        '</div>' +
        conclusionRows +
      '</section>' +

      // 區塊 4：近 12 個月趨勢
      '<section class="report-card">' +
        '<div class="report-section-head">' +
          '<div><h3><i class="ti ti-trending-up"></i> 近 12 個月趨勢</h3><p class="report-section-sub">每月新來人數與成功進小組人數對照（依填表月份）</p></div>' +
          '<div class="report-legend">' +
            '<span><i class="report-legend-dot is-soft"></i>新來</span>' +
            '<span><i class="report-legend-dot is-primary"></i>進小組</span>' +
          '</div>' +
        '</div>' +
        renderMonthlySvg(report.monthlyTrend) +
      '</section>' +

      // 區塊 5：各區跟進概況
      '<section class="report-card">' +
        '<div class="report-section-head">' +
          '<div><h3><i class="ti ti-building-community"></i> 各區跟進概況</h3><p class="report-section-sub">全部欄位皆依上方所選區間統計；逾期為此區間內尚未開始（>7 天）或跟進超過 5 週未結案</p></div>' +
        '</div>' +
        districtRows +
      '</section>' +

      // 區塊 6：新人輪廓（堂別／信仰／年齡／身分）
      '<section class="report-card">' +
        '<div class="report-section-head">' +
          '<div><h3><i class="ti ti-users"></i> 新人輪廓分布</h3><p class="report-section-sub">依此區間新來 ' + s.total + ' 人統計（皆來自既有新人表欄位）</p></div>' +
        '</div>' +
        (s.total === 0
          ? '<div class="report-empty-inline">此區間尚無新人資料，請切換其他時間區間查看。</div>'
          : '<div class="report-profile-grid">' +
              renderProfileBlock('主日堂別', report.profiles.service) +
              renderProfileBlock('信仰背景', report.profiles.isChristian) +
              renderProfileBlock('年齡層', report.profiles.ageGroup) +
              renderProfileBlock('身分', report.profiles.identity) +
            '</div>') +
      '</section>';
  }

  function getPreviewData() {
    return {
      success: true,
      today: '2026-12-29',
      activeDistricts: ['青年區', '社青區', '成人一區', '成人二區'],
      records: [
        // 12月（本季）
        { fillDate: '2026-12-27', assignDate: '', service: '週六青年', district: '', leader: '', group: '', isUnassigned: true, isDirectClosed: false, weeksFilled: 0, latestWeekStatus: '', conclusion: '', identity: '學生', isChristian: '否', ageGroup: '19–25歲', name: '林同學（示範）' },
        { fillDate: '2026-12-14', assignDate: '', service: '第二堂', district: '', leader: '', group: '', isUnassigned: true, isDirectClosed: false, weeksFilled: 0, latestWeekStatus: '', conclusion: '', identity: '社青', isChristian: '否', ageGroup: '26–35歲', name: '張先生（示範）' },
        { fillDate: '2026-12-18', assignDate: '2026-12-19', service: '週六青年', district: '青年區', leader: '青年組長甲', group: '光鹽小組', isUnassigned: false, isDirectClosed: false, weeksFilled: 0, latestWeekStatus: '', conclusion: '', identity: '學生', isChristian: '否', ageGroup: '18歲以下', name: '陳同學（示範）' },
        { fillDate: '2026-12-06', assignDate: '2026-12-08', service: '第二堂', district: '社青區', leader: '社青組長乙', group: '喜樂小組', isUnassigned: false, isDirectClosed: false, weeksFilled: 2, latestWeekStatus: '跟進中', conclusion: '', identity: '社青', isChristian: '是', ageGroup: '26–35歲', name: '王小姐（示範）' },
        { fillDate: '2026-12-05', assignDate: '2026-12-06', service: '第一堂', district: '成人一區', leader: '成人組長丙', group: '恩典小組', isUnassigned: false, isDirectClosed: false, weeksFilled: 3, latestWeekStatus: '加入小組', conclusion: '加入小組', identity: '成人', isChristian: '是', ageGroup: '36–50歲', name: '' },
        { fillDate: '2026-12-01', assignDate: '2026-12-02', service: '第二堂', district: '', leader: '（未指派.直接結案）', group: '', isUnassigned: false, isDirectClosed: true, weeksFilled: 0, latestWeekStatus: '', conclusion: '轉介其他分堂', identity: '社青', isChristian: '是', ageGroup: '26–35歲', name: '' },
        // 11月（本季）
        { fillDate: '2026-11-18', assignDate: '2026-11-20', service: '週六青年', district: '青年區', leader: '青年組長甲', group: '光鹽小組', isUnassigned: false, isDirectClosed: false, weeksFilled: 4, latestWeekStatus: '跟進中', conclusion: '', identity: '學生', isChristian: '否', ageGroup: '19–25歲', name: '吳同學（示範）' },
        { fillDate: '2026-11-15', assignDate: '2026-11-17', service: '第一堂', district: '成人一區', leader: '成人組長丙', group: '恩典小組', isUnassigned: false, isDirectClosed: false, weeksFilled: 3, latestWeekStatus: '加入小組', conclusion: '加入小組', identity: '成人', isChristian: '否', ageGroup: '36–50歲', name: '' },
        { fillDate: '2026-11-10', assignDate: '2026-11-12', service: '第二堂', district: '社青區', leader: '社青組長乙', group: '喜樂小組', isUnassigned: false, isDirectClosed: false, weeksFilled: 2, latestWeekStatus: '聯絡不上', conclusion: '聯絡不上', identity: '社青', isChristian: '否', ageGroup: '26–35歲', name: '' },
        { fillDate: '2026-11-08', assignDate: '2026-11-09', service: '週六青年', district: '青年區', leader: '青年組長甲', group: '光鹽小組', isUnassigned: false, isDirectClosed: false, weeksFilled: 3, latestWeekStatus: '加入小組', conclusion: '加入小組', identity: '學生', isChristian: '否', ageGroup: '19–25歲', name: '' },
        // 10月（本季）
        { fillDate: '2026-10-25', assignDate: '2026-10-27', service: '第一堂', district: '成人二區', leader: '成人組長丁', group: '和平小組', isUnassigned: false, isDirectClosed: false, weeksFilled: 2, latestWeekStatus: '加入小組', conclusion: '加入小組', identity: '成人', isChristian: '是', ageGroup: '51歲以上', name: '' },
        { fillDate: '2026-10-18', assignDate: '2026-10-20', service: '第二堂', district: '社青區', leader: '社青組長乙', group: '喜樂小組', isUnassigned: false, isDirectClosed: false, weeksFilled: 4, latestWeekStatus: '沒興趣', conclusion: '不跟進', identity: '社青', isChristian: '否', ageGroup: '26–35歲', name: '' },
        { fillDate: '2026-10-12', assignDate: '2026-10-14', service: '週六青年', district: '青年區', leader: '青年組長甲', group: '光鹽小組', isUnassigned: false, isDirectClosed: false, weeksFilled: 3, latestWeekStatus: '加入小組', conclusion: '加入小組', identity: '學生', isChristian: '是', ageGroup: '19–25歲', name: '' },
        // 更早月份（趨勢用）
        { fillDate: '2026-09-14', assignDate: '2026-09-16', service: '第二堂', district: '社青區', leader: '社青組長乙', group: '喜樂小組', isUnassigned: false, isDirectClosed: false, weeksFilled: 3, latestWeekStatus: '加入小組', conclusion: '加入小組', identity: '社青', isChristian: '否', ageGroup: '26–35歲', name: '' },
        { fillDate: '2026-09-07', assignDate: '2026-09-09', service: '第一堂', district: '成人一區', leader: '成人組長丙', group: '恩典小組', isUnassigned: false, isDirectClosed: false, weeksFilled: 2, latestWeekStatus: '聯絡不上', conclusion: '聯絡不上', identity: '成人', isChristian: '否', ageGroup: '36–50歲', name: '' },
        { fillDate: '2026-08-22', assignDate: '2026-08-24', service: '週六青年', district: '青年區', leader: '青年組長甲', group: '光鹽小組', isUnassigned: false, isDirectClosed: false, weeksFilled: 4, latestWeekStatus: '加入小組', conclusion: '加入小組', identity: '學生', isChristian: '否', ageGroup: '18歲以下', name: '' },
        { fillDate: '2026-08-15', assignDate: '2026-08-17', service: '週六青年', district: '青年區', leader: '青年組長甲', group: '光鹽小組', isUnassigned: false, isDirectClosed: false, weeksFilled: 3, latestWeekStatus: '加入小組', conclusion: '加入小組', identity: '學生', isChristian: '是', ageGroup: '19–25歲', name: '' },
        { fillDate: '2026-07-12', assignDate: '2026-07-14', service: '第二堂', district: '社青區', leader: '社青組長乙', group: '喜樂小組', isUnassigned: false, isDirectClosed: false, weeksFilled: 2, latestWeekStatus: '加入小組', conclusion: '加入小組', identity: '社青', isChristian: '否', ageGroup: '26–35歲', name: '' },
        { fillDate: '2026-06-08', assignDate: '2026-06-10', service: '第一堂', district: '成人一區', leader: '成人組長丙', group: '恩典小組', isUnassigned: false, isDirectClosed: false, weeksFilled: 1, latestWeekStatus: '其他', conclusion: '其他', identity: '成人', isChristian: '是', ageGroup: '36–50歲', name: '' },
        { fillDate: '2026-04-19', assignDate: '2026-04-21', service: '週六青年', district: '青年區', leader: '青年組長甲', group: '光鹽小組', isUnassigned: false, isDirectClosed: false, weeksFilled: 3, latestWeekStatus: '加入小組', conclusion: '加入小組', identity: '學生', isChristian: '否', ageGroup: '19–25歲', name: '' }
      ]
    };
  }

  return {
    resolveRange: resolveRange,
    computeReport: computeReport,
    renderReportHtml: renderReportHtml,
    getPreviewData: getPreviewData
  };
}));
