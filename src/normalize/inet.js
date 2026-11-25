'use strict';

const { decodeHtmlEntities, htmlToText } = require('../util');
const privacy = require('../privacy');
const { numberOrNull, textOrNull } = require('./common');

function cleanText(html) {
  if (html === null || html === undefined) return '';
  return decodeHtmlEntities(
    String(html)
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
  ).replace(/\s+/g, ' ').trim();
}

function normalizeOptional(text) {
  const value = textOrNull(text);
  if (!value) return null;
  if (value === '—' || value === '-' || value === '(未设置)' || value === '无') return null;
  return value;
}

function parseTrafficBytes(text) {
  const value = textOrNull(text);
  if (!value) return null;
  const match = /^([\d.]+)\s*(TB?|GB?|MB?|KB?|B)\b/i.exec(value);
  if (!match) return null;
  const num = Number(match[1]);
  if (!isFinite(num)) return null;
  const unit = match[2].toUpperCase().charAt(0);
  const factors = { B: 1, K: 1024, M: 1024 ** 2, G: 1024 ** 3, T: 1024 ** 4 };
  return Math.round(num * (factors[unit] || 1));
}

function parseAmountYuan(text) {
  const value = textOrNull(text);
  if (!value) return null;
  if (value === '免费') return 0;
  const cleaned = value.replace(/[¥￥元,\s]/g, '');
  const num = Number(cleaned);
  return isFinite(num) ? num : null;
}

function extractBalancedTag(html, startIndex, tagName) {
  if (startIndex < 0 || !html) return null;
  const openRe = new RegExp('<' + tagName + '(?=[\\s>/])', 'gi');
  const closeRe = new RegExp('</' + tagName + '\\s*>', 'gi');
  const tagRe = new RegExp('<(/?)' + tagName + '(?=[\\s>/])[^>]*>', 'gi');
  tagRe.lastIndex = startIndex;
  let depth = 0;
  let match;
  while ((match = tagRe.exec(html)) !== null) {
    if (match[1]) {
      depth--;
      if (depth === 0) {
        return {
          html: html.slice(startIndex, tagRe.lastIndex),
          start: startIndex,
          end: tagRe.lastIndex
        };
      }
    } else {
      depth++;
    }
  }
  void openRe;
  void closeRe;
  return null;
}

function findTagBySelector(html, tagName, attrPattern) {
  const openRe = new RegExp('<' + tagName + '\\b([^>]*)>', 'gi');
  let match;
  while ((match = openRe.exec(html || '')) !== null) {
    if (!attrPattern || attrPattern.test(match[1])) {
      return extractBalancedTag(html, match.index, tagName);
    }
  }
  return null;
}

function findAllDirectChildren(innerHtml, tagName) {
  const results = [];
  const tagRe = new RegExp('<' + tagName + '(?=[\\s>/])', 'gi');
  let cursor = 0;
  while (cursor < innerHtml.length) {
    tagRe.lastIndex = cursor;
    const match = tagRe.exec(innerHtml);
    if (!match) break;
    const block = extractBalancedTag(innerHtml, match.index, tagName);
    if (!block) break;
    results.push(block);
    cursor = block.end;
  }
  return results;
}

function attrValue(attrs, name) {
  const re = new RegExp('(?:^|\\s)' + name + '\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\'|([^\\s>]+))', 'i');
  const match = re.exec(attrs || '');
  if (!match) return null;
  return decodeHtmlEntities(match[1] !== undefined ? match[1] : (match[2] !== undefined ? match[2] : match[3]));
}

function rowOpenAttrs(trHtml) {
  const match = /^<tr\b([^>]*)>/i.exec(trHtml || '');
  return match ? match[1] : '';
}

function extractCells(trHtml) {
  const inner = trHtml.replace(/^<tr\b[^>]*>/i, '').replace(/<\/tr>\s*$/i, '');
  const cellRe = /<(t[dh])(?=[\s>/])/gi;
  const cells = [];
  let cursor = 0;
  while (cursor < inner.length) {
    cellRe.lastIndex = cursor;
    const match = cellRe.exec(inner);
    if (!match) break;
    const tag = match[1].toLowerCase();
    const block = extractBalancedTag(inner, match.index, tag);
    if (!block) break;
    const content = block.html.replace(/^<t[dh]\b[^>]*>/i, '').replace(/<\/t[dh]>\s*$/i, '');
    cells.push({
      tag: tag,
      html: content,
      text: cleanText(content)
    });
    cursor = block.end;
  }
  return cells;
}

function extractTable(tableHtml) {
  if (!tableHtml) return { headers: [], rows: [] };
  const thead = findTagBySelector(tableHtml, 'thead');
  const tbody = findTagBySelector(tableHtml, 'tbody');
  const headers = [];
  if (thead) {
    const trs = findAllDirectChildren(thead.html.replace(/^<thead\b[^>]*>/i, '').replace(/<\/thead>\s*$/i, ''), 'tr');
    if (trs.length) {
      extractCells(trs[0].html).forEach(function (cell) { headers.push(cell.text); });
    }
  }
  const rows = [];
  if (tbody) {
    const bodyInner = tbody.html.replace(/^<tbody\b[^>]*>/i, '').replace(/<\/tbody>\s*$/i, '');
    const trs = findAllDirectChildren(bodyInner, 'tr');
    trs.forEach(function (tr) {
      const attrs = rowOpenAttrs(tr.html);
      const cls = attrValue(attrs, 'class') || '';
      const cells = extractCells(tr.html);
      const isEmptyRow = cells.length === 1 && /class=["'][^"']*(?:empty|suspension-empty)/i.test(tr.html);
      if (isEmptyRow) return;
      rows.push({
        html: tr.html,
        attrs: attrs,
        className: cls,
        dataKey: attrValue(attrs, 'data-key'),
        cells: cells
      });
    });
  }
  return { headers: headers, rows: rows };
}

function parsePagination(html, requestedPage, requestedSize) {
  const summaryBlock = findTagBySelector(html, 'div', /class=["'][^"']*\bsummary\b/i);
  const summaryText = summaryBlock ? cleanText(summaryBlock.html) : '';
  const totalMatch = /共\s*(\d+)\s*条/.exec(summaryText);
  const total = totalMatch ? Number(totalMatch[1]) : null;

  const ulBlock = findTagBySelector(html, 'ul', /class=["'][^"']*\bpagination\b/i);
  let activePage = null;
  let maxPage = 0;
  let perPage = null;

  if (ulBlock) {
    const activeMatch = /<li[^>]*class=["'][^"']*\bactive\b[^"']*["'][^>]*>[\s\S]*?<a[^>]*>(\d+)<\/a>/i.exec(ulBlock.html);
    if (activeMatch) activePage = Number(activeMatch[1]);

    const linkRe = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
    let m;
    while ((m = linkRe.exec(ulBlock.html)) !== null) {
      const href = attrValue(m[1], 'href') || '';
      const dataPage = attrValue(m[1], 'data-page');
      const labelNum = Number(cleanText(m[2]));
      if (isFinite(labelNum) && labelNum > maxPage) maxPage = labelNum;
      if (dataPage !== null && /^\d+$/.test(dataPage)) {
        const p = Number(dataPage) + 1;
        if (p > maxPage) maxPage = p;
      }
      const pageMatch = /[?&]page=(\d+)/.exec(href);
      if (pageMatch) {
        const p = Number(pageMatch[1]);
        if (p > maxPage) maxPage = p;
      }
      if (perPage === null) {
        const sizeMatch = /[?&]per-page=(\d+)/.exec(href);
        if (sizeMatch) perPage = Number(sizeMatch[1]);
      }
    }
  }

  const page = activePage || numberOrNull(requestedPage) || 1;
  const pageSize = numberOrNull(requestedSize) || perPage || 10;
  let totalPages = maxPage;
  if (total === 0) totalPages = 0;
  else if (total !== null && pageSize > 0) totalPages = Math.max(totalPages, Math.ceil(total / pageSize));

  return {
    page: page,
    pageSize: pageSize,
    total: total,
    totalPages: totalPages
  };
}

function parseInetHome(html) {
  const userSection = findTagBySelector(html, 'div', /class=["'][^"']*\bquery-user\b/i);
  const account = {
    studentId: null,
    name: null,
    status: null,
    availableTraffic: null,
    availableTrafficBytes: null,
    macAuthEnabled: null,
    onlineCount: null
  };

  if (userSection) {
    const liRe = /<li[^>]*class=["'][^"']*list-group-item[^"']*["'][^>]*>([\s\S]*?)<\/li>/gi;
    let match;
    while ((match = liRe.exec(userSection.html)) !== null) {
      const itemHtml = match[1];
      const labelMatch = /<label[^>]*>([\s\S]*?)<\/label>/i.exec(itemHtml);
      if (!labelMatch) continue;
      const label = cleanText(labelMatch[1]).replace(/[：:]$/, '');
      const val = cleanText(itemHtml.slice(labelMatch.index + labelMatch[0].length));
      if (label === '学工号') account.studentId = privacy.displayStudentId(val);
      else if (label === '姓名') account.name = privacy.displayName(val);
      else if (label === '账户状态') account.status = textOrNull(val);
      else if (label === '总可用流量') {
        account.availableTraffic = textOrNull(val);
        account.availableTrafficBytes = parseTrafficBytes(val);
      } else if (label === '无感知认证') {
        account.macAuthEnabled = val === '已开启' ? true : (val === '已关闭' ? false : null);
      } else if (label === '在线设备数量') {
        account.onlineCount = numberOrNull(val);
      }
    }
  }

  const onlineSection = findTagBySelector(html, 'div', /class=["'][^"']*\bquery-online\b/i);
  const onlineTableBlock = onlineSection ? findTagBySelector(onlineSection.html, 'table') : findTagBySelector(html, 'table', /class=["'][^"']*\bhome-device-table\b/i);
  const onlineDevices = [];
  if (onlineTableBlock) {
    const parsed = extractTable(onlineTableBlock.html);
    parsed.rows.forEach(function (row) {
      if (row.cells.length < 5) return;
      const ip = textOrNull(row.cells[0].text);
      const onlineAt = textOrNull(row.cells[1].text);
      const usedTraffic = textOrNull(row.cells[2].text);
      const productName = textOrNull(row.cells[3].text);
      const mac = privacy.displayMac(row.cells[4].text);
      const remark = row.cells[5] ? normalizeOptional(row.cells[5].text) : null;
      onlineDevices.push({
        sessionId: row.dataKey,
        ip: ip,
        onlineAt: onlineAt,
        usedTraffic: usedTraffic,
        usedTrafficBytes: parseTrafficBytes(usedTraffic),
        productName: productName,
        mac: mac,
        remark: remark
      });
    });
  }

  const w5Container = findTagBySelector(html, 'div', /id=["']w5-container["']/i) ||
    findTagBySelector(html, 'div', /id=["']w5["']/i);
  const products = [];
  if (w5Container) {
    const w5Table = findTagBySelector(w5Container.html, 'table');
    if (w5Table) {
      const parsed = extractTable(w5Table.html);
      for (let i = 0; i < parsed.rows.length; i++) {
        const row = parsed.rows[i];
        if (/\bkv-expand-detail-row\b/i.test(row.className)) {
          const prev = products[products.length - 1];
          if (prev) {
            const subTable = findTagBySelector(row.html, 'table');
            if (subTable) {
              const sub = extractTable(subTable.html);
              sub.rows.forEach(function (pkgRow) {
                if (pkgRow.cells.length < 4) return;
                const remaining = textOrNull(pkgRow.cells[1].text);
                const price = textOrNull(pkgRow.cells[3].text);
                const statsText = pkgRow.cells[4] ? pkgRow.cells[4].text : '';
                const totalMatch = /总流量[：:]\s*([^\s]+)/.exec(statsText);
                const pctMatch = /(\d+(?:\.\d+)?)\s*%/.exec(statsText);
                const totalTraffic = totalMatch ? totalMatch[1] : null;
                prev.packages.push({
                  id: pkgRow.dataKey,
                  name: textOrNull(pkgRow.cells[0].text),
                  remainingTraffic: remaining,
                  remainingTrafficBytes: parseTrafficBytes(remaining),
                  expireAt: normalizeOptional(pkgRow.cells[2].text),
                  price: price,
                  priceYuan: parseAmountYuan(price),
                  totalTraffic: totalTraffic,
                  totalTrafficBytes: parseTrafficBytes(totalTraffic),
                  percent: pctMatch ? numberOrNull(pctMatch[1]) : null
                });
              });
            }
          }
          continue;
        }

        if (row.cells.length < 5) continue;
        const idText = textOrNull(row.cells[0].text);
        const used = textOrNull(row.cells[3].text);
        products.push({
          id: numberOrNull(idText) !== null ? numberOrNull(idText) : idText,
          name: textOrNull(row.cells[1].text),
          policy: textOrNull(row.cells[2].text),
          usedTraffic: used,
          usedTrafficBytes: parseTrafficBytes(used),
          settlementDate: normalizeOptional(row.cells[4].text),
          packages: []
        });
      }
    }
  }

  const billingBlock = findTagBySelector(html, 'div', /class=["'][^"']*\bhome-billing-explanation\b/i);
  const billingExplanation = billingBlock ? htmlToText(billingBlock.html) : null;

  return {
    account: account,
    onlineDevices: onlineDevices,
    products: products,
    billingExplanation: billingExplanation
  };
}

function parseInetCenter(html) {
  const detailsBlock = findTagBySelector(html, 'div', /class=["'][^"']*\bcenter-profile-details\b/i);
  let group = null;
  let name = null;
  let studentId = null;

  if (detailsBlock) {
    const h1 = /<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(detailsBlock.html);
    if (h1) name = privacy.displayName(cleanText(h1[1]));
    const grp = /<p[^>]*class=["'][^"']*\bcenter-group\b[^"']*["'][^>]*>([\s\S]*?)<\/p>/i.exec(detailsBlock.html);
    if (grp) group = textOrNull(cleanText(grp[1]));
    const sid = /学工号[：:]\s*([^\s<]+)/.exec(cleanText(detailsBlock.html));
    if (sid) studentId = privacy.displayStudentId(sid[1]);
  }

  let email = null;
  let phone = null;
  const cardRe = /<div[^>]*class=["'][^"']*\bcenter-field-card\b[^"']*["'][^>]*>([\s\S]*?)<\/div>\s*<\/div>/gi;
  const fieldGrid = findTagBySelector(html, 'div', /class=["'][^"']*\bcenter-field-grid\b/i);
  if (fieldGrid) {
    const cards = findAllDirectChildren(
      fieldGrid.html.replace(/^<div\b[^>]*>/i, '').replace(/<\/div>\s*$/i, ''),
      'div'
    );
    cards.forEach(function (card) {
      const labelBlock = findTagBySelector(card.html, 'div', /class=["'][^"']*\bcenter-field-label\b/i);
      const valBlock = findTagBySelector(card.html, 'div', /class=["'][^"']*\bcenter-field-value\b/i);
      if (!labelBlock || !valBlock) return;
      const label = cleanText(labelBlock.html);
      const val = cleanText(valBlock.html);
      if (label === '学工号') studentId = privacy.displayStudentId(val);
      else if (label === '用户姓名' || label === '姓名') name = privacy.displayName(val);
      else if (label === '邮箱') email = privacy.displayEmail(normalizeOptional(val));
      else if (label === '手机号') phone = privacy.displayPhone(normalizeOptional(val));
    });
  }
  void cardRe;

  let accountStatus = null;
  let settlementDate = null;
  const statusGrid = findTagBySelector(html, 'div', /class=["'][^"']*\bcenter-status-grid\b/i);
  if (statusGrid) {
    const items = findAllDirectChildren(
      statusGrid.html.replace(/^<div\b[^>]*>/i, '').replace(/<\/div>\s*$/i, ''),
      'div'
    );
    items.forEach(function (item) {
      const labelBlock = findTagBySelector(item.html, 'div', /class=["'][^"']*\bcenter-status-label\b/i);
      const valBlock = findTagBySelector(item.html, 'div', /class=["'][^"']*\bcenter-status-value\b/i);
      if (!labelBlock || !valBlock) return;
      const label = cleanText(labelBlock.html);
      const val = cleanText(valBlock.html);
      if (label === '账户状态') accountStatus = textOrNull(val);
      else if (label === '结算日期') settlementDate = normalizeOptional(val);
    });
  }

  const pkgTable = findTagBySelector(html, 'table', /class=["'][^"']*\bcenter-package-table\b/i);
  const packages = [];
  if (pkgTable) {
    extractTable(pkgTable.html).rows.forEach(function (row) {
      if (row.cells.length < 5) return;
      const remaining = textOrNull(row.cells[3].text);
      packages.push({
        name: textOrNull(row.cells[0].text),
        productName: textOrNull(row.cells[1].text),
        purchasedAt: normalizeOptional(row.cells[2].text),
        remainingTraffic: remaining,
        remainingTrafficBytes: parseTrafficBytes(remaining),
        expireAt: normalizeOptional(row.cells[4].text)
      });
    });
  }

  return {
    studentId: studentId,
    name: name,
    group: group,
    email: email,
    phone: phone,
    accountStatus: accountStatus,
    settlementDate: settlementDate,
    packages: packages
  };
}

function parseInetMacAuth(html) {
  let enabled = null;
  const switchMatch = /<a\b([^>]*\bauth-switch\b[^>]*)>/i.exec(html || '');
  if (switchMatch) {
    const checked = attrValue(switchMatch[1], 'aria-checked');
    if (checked === 'true') enabled = true;
    else if (checked === 'false') enabled = false;
  }

  const tableBlock = findTagBySelector(html, 'table', /class=["'][^"']*\bauth-device-table\b/i);
  const devices = [];
  if (tableBlock) {
    extractTable(tableBlock.html).rows.forEach(function (row) {
      if (row.cells.length < 3) return;
      const opsHtml = row.cells[3] ? row.cells[3].html : '';
      let locked = null;
      if (/unlock-mac/i.test(opsHtml)) locked = true;
      else if (/lock-mac/i.test(opsHtml)) locked = false;
      devices.push({
        name: normalizeOptional(row.cells[0].text),
        mac: privacy.displayMac(row.cells[1].text),
        addedAt: normalizeOptional(row.cells[2].text),
        locked: locked
      });
    });
  }

  return {
    enabled: enabled,
    devices: devices
  };
}

function parseInetPackages(html) {
  const card = findTagBySelector(html, 'div', /class=["'][^"']*\bcurrent-package-card\b/i);
  let remainingTraffic = null;
  let productGroup = null;
  let onlineCount = null;
  let maxOnline = null;

  if (card) {
    const titleBlock = findTagBySelector(card.html, 'div', /class=["'][^"']*\bpkg-title\b/i);
    if (titleBlock) {
      const titleText = cleanText(titleBlock.html).replace(/^当前剩余流量[：:]\s*/, '');
      remainingTraffic = textOrNull(titleText);
    }
    const descBlock = findTagBySelector(card.html, 'div', /class=["'][^"']*\bpkg-desc\b/i);
    if (descBlock) productGroup = textOrNull(cleanText(descBlock.html));

    const onlineMatch = /id=["']package-online-count["'][^>]*>([\s\S]*?)<\/span>/i.exec(card.html);
    if (onlineMatch) onlineCount = numberOrNull(cleanText(onlineMatch[1]));
    const maxMatch = /id=["']package-max-online["'][^>]*>([\s\S]*?)<\/span>/i.exec(card.html);
    if (maxMatch) maxOnline = numberOrNull(cleanText(maxMatch[1]));
  }

  const noticeMatch = /id=["']package-connection-notice["'][^>]*>([\s\S]*?)<\/span>/i.exec(html || '');
  const notice = noticeMatch ? textOrNull(cleanText(noticeMatch[1])) : null;

  const cardsContainer = findTagBySelector(html, 'div', /id=["']package-cards["']/i);
  const packages = [];
  if (cardsContainer) {
    const inner = cardsContainer.html.replace(/^<div\b[^>]*>/i, '').replace(/<\/div>\s*$/i, '');
    const labels = findAllDirectChildren(inner, 'label');
    labels.forEach(function (label) {
      if (!/\bpkg-card\b/i.test(label.html)) return;
      const inputMatch = /<input\b([^>]*)>/i.exec(label.html);
      const id = inputMatch ? attrValue(inputMatch[1], 'value') : null;
      const text = cleanText(label.html);
      const priceMatch = /(¥\s*[\d.]+|免费)/.exec(text);
      const price = priceMatch ? priceMatch[1].replace(/\s+/g, '') : null;

      // 提取标题、额度与说明文本片段
      const noInput = label.html.replace(/<input\b[^>]*>/gi, '');
      const parts = noInput
        .split(/<\/(?:div|span|p|strong|h[1-6])>/i)
        .map(cleanText)
        .filter(Boolean);
      const name = parts[0] || text;
      const detailParts = parts.slice(1).filter(function (part) {
        return part !== price && part !== '-';
      });
      const quota = detailParts.find(function (part) {
        return /(?:\d+(?:\.\d+)?\s*(?:TB?|GB?|MB?|KB?)|无限)/i.test(part);
      }) || null;

      packages.push({
        id: numberOrNull(id) !== null ? numberOrNull(id) : id,
        name: textOrNull(name),
        price: price,
        priceYuan: parseAmountYuan(price),
        quota: quota,
        description: detailParts.length ? detailParts.join(' · ') : null
      });
    });
  }

  return {
    remainingTraffic: remainingTraffic,
    remainingTrafficBytes: parseTrafficBytes(remainingTraffic),
    productGroup: productGroup,
    onlineCount: onlineCount,
    maxOnline: maxOnline,
    notice: notice,
    packages: packages
  };
}

function parseInetSuspension(html) {
  const titleBlock = findTagBySelector(html, 'div', /class=["'][^"']*\bsuspension-status-title\b/i);
  const descBlock = findTagBySelector(html, 'div', /class=["'][^"']*\bsuspension-status-desc\b/i);
  const tableBlock = findTagBySelector(html, 'table', /class=["'][^"']*\bsuspension-table\b/i);

  const records = [];
  if (tableBlock) {
    extractTable(tableBlock.html).rows.forEach(function (row) {
      if (row.cells.length < 4) return;
      records.push({
        stoppedAt: normalizeOptional(row.cells[0].text),
        resumedAt: normalizeOptional(row.cells[1].text),
        duration: normalizeOptional(row.cells[2].text),
        status: textOrNull(row.cells[3].text)
      });
    });
  }

  return {
    status: titleBlock ? textOrNull(cleanText(titleBlock.html)) : null,
    description: descBlock ? textOrNull(cleanText(descBlock.html)) : null,
    records: records
  };
}

function parseInetAuthLog(html, query) {
  const opts = query || {};
  const tableBlock = findTagBySelector(html, 'table', /class=["'][^"']*\brecords-table\b/i);
  const items = [];
  if (tableBlock) {
    extractTable(tableBlock.html).rows.forEach(function (row) {
      if (row.cells.length < 5) return;
      items.push({
        time: textOrNull(row.cells[0].text),
        ip: textOrNull(row.cells[1].text),
        mac: privacy.displayMac(row.cells[2].text),
        result: textOrNull(row.cells[3].text),
        reason: normalizeOptional(row.cells[4].text)
      });
    });
  }
  const pageInfo = parsePagination(html, opts.page, opts.size);
  return Object.assign({ items: items }, pageInfo, {
    total: pageInfo.total !== null ? pageInfo.total : items.length
  });
}

function parseInetDetailLog(html, query) {
  const opts = query || {};
  const tableBlock = findTagBySelector(html, 'table', /class=["'][^"']*\brecords-table\b/i);
  const items = [];
  if (tableBlock) {
    extractTable(tableBlock.html).rows.forEach(function (row) {
      if (row.cells.length < 10) return;
      const usedTraffic = textOrNull(row.cells[8].text);
      const ipv6Raw = textOrNull(row.cells[6].text);
      items.push({
        account: privacy.displayStudentId(row.cells[0].text),
        onlineAt: textOrNull(row.cells[1].text),
        offlineAt: normalizeOptional(row.cells[2].text),
        mac: privacy.displayMac(row.cells[3].text),
        os: normalizeOptional(row.cells[4].text),
        ip: normalizeOptional(row.cells[5].text),
        ipv6: ipv6Raw === '::' ? null : normalizeOptional(ipv6Raw),
        productName: textOrNull(row.cells[7].text),
        usedTraffic: usedTraffic,
        usedTrafficBytes: parseTrafficBytes(usedTraffic),
        duration: normalizeOptional(row.cells[9].text)
      });
    });
  }
  const pageInfo = parsePagination(html, opts.page, opts.size);
  return Object.assign({ items: items }, pageInfo, {
    total: pageInfo.total !== null ? pageInfo.total : items.length
  });
}

function parseInetPayLog(html, query) {
  const opts = query || {};
  const tableBlock = findTagBySelector(html, 'table', /class=["'][^"']*\brecords-table\b/i);
  const items = [];
  if (tableBlock) {
    extractTable(tableBlock.html).rows.forEach(function (row) {
      if (row.cells.length < 5) return;
      const amount = textOrNull(row.cells[2].text);
      items.push({
        id: row.dataKey,
        time: textOrNull(row.cells[0].text),
        type: textOrNull(row.cells[1].text),
        amount: amount,
        amountYuan: parseAmountYuan(amount),
        payMethod: textOrNull(row.cells[3].text),
        status: textOrNull(row.cells[4].text)
      });
    });
  }
  const pageInfo = parsePagination(html, opts.page, opts.size);
  return Object.assign({ items: items }, pageInfo, {
    total: pageInfo.total !== null ? pageInfo.total : items.length
  });
}

module.exports = {
  parseTrafficBytes,
  parseAmountYuan,
  parsePagination,
  parseInetHome,
  parseInetCenter,
  parseInetMacAuth,
  parseInetPackages,
  parseInetSuspension,
  parseInetAuthLog,
  parseInetDetailLog,
  parseInetPayLog
};
