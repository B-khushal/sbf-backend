const prisma = require('../config/prisma');
const {
  extractClientIp,
  normalizeIp,
  parseUserAgentDetails,
  classifyTrafficSource,
} = require('../utils/trafficAttribution');
const { ensureTrafficClickLogsTable } = require('../services/marketingAnalyticsInit');

const INTERNAL_PATH_RE = /^\/(admin|marketing|vendor|delivery|api)(\/|$)/i;

const resolveDateWindow = (preset, dateFrom, dateTo) => {
  const now = new Date();
  let start = null;
  let end = new Date(now);

  if (dateFrom || dateTo) {
    if (dateFrom) {
      start = new Date(`${dateFrom}T00:00:00.000Z`);
      if (isNaN(start.getTime())) start = new Date(dateFrom);
    }
    if (dateTo) {
      end = new Date(`${dateTo}T23:59:59.999Z`);
      if (isNaN(end.getTime())) end = new Date(dateTo);
    }
    return { start, end };
  }

  switch (String(preset || '7d').toLowerCase()) {
    case 'today': {
      start = new Date(now);
      start.setHours(0, 0, 0, 0);
      break;
    }
    case 'yesterday': {
      start = new Date(now);
      start.setDate(start.getDate() - 1);
      start.setHours(0, 0, 0, 0);
      end = new Date(start);
      end.setHours(23, 59, 59, 999);
      break;
    }
    case '7d': {
      start = new Date(now);
      start.setDate(start.getDate() - 6);
      start.setHours(0, 0, 0, 0);
      break;
    }
    case '30d': {
      start = new Date(now);
      start.setDate(start.getDate() - 29);
      start.setHours(0, 0, 0, 0);
      break;
    }
    case 'this_month': {
      start = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
      break;
    }
    case 'all':
    default: {
      start = null;
      break;
    }
  }

  return { start, end };
};

const getAdminLogs = async (req, res) => {
  try {
    const {
      page = 1,
      limit = 25,
      search = '',
      actionType,
      userType = 'all',
      url = '',
      method = 'all',
      status = 'all',
      dateFrom = '',
      dateTo = '',
      sortBy = 'timestamp',
      sortOrder = 'desc',
    } = req.query;

    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const limitNum = Math.min(1000, Math.max(1, parseInt(limit, 10) || 25));
    const skip = (pageNum - 1) * limitNum;

    const [allLogs, allUsers] = await Promise.all([
      prisma.activityLog.findMany({ orderBy: { createdAt: 'desc' } }),
      prisma.user.findMany(),
    ]);

    const userMap = {};
    allUsers.forEach((u) => {
      userMap[u.id] = u;
    });

    const fromTs = dateFrom ? new Date(`${dateFrom}T00:00:00.000Z`).getTime() : null;
    const toTs = dateTo ? new Date(`${dateTo}T23:59:59.999Z`).getTime() : null;

    let filtered = allLogs;

    // Filter by userType (customer vs admin vs all)
    if (userType === 'customer') {
      filtered = filtered.filter((l) => {
        const u = l.userId ? userMap[l.userId] : null;
        const role = u ? u.role : 'customer';
        return role === 'customer' || role === 'user';
      });
    } else if (userType === 'admin') {
      filtered = filtered.filter((l) => {
        const u = l.userId ? userMap[l.userId] : null;
        const role = u ? u.role : 'customer';
        return role === 'admin' || role === 'vendor' || role === 'staff';
      });
    }

    if (actionType && actionType !== 'all') {
      filtered = filtered.filter((l) => (l.action || '').toLowerCase() === String(actionType).toLowerCase());
    }

    if (url && String(url).trim()) {
      const uq = String(url).trim().toLowerCase();
      filtered = filtered.filter((l) => {
        const rowUrl = (l.details && typeof l.details === 'object' ? l.details.url : '') || l.url || '';
        return String(rowUrl).toLowerCase().includes(uq);
      });
    }

    if (method && method !== 'all') {
      const mq = String(method).toUpperCase();
      filtered = filtered.filter((l) => {
        const rowMethod = (l.details && typeof l.details === 'object' ? l.details.method : '') || l.method || 'POST';
        return String(rowMethod).toUpperCase() === mq;
      });
    }

    if (status && status !== 'all') {
      const sq = String(status).toLowerCase();
      filtered = filtered.filter((l) => {
        const rowStatus = (l.details && typeof l.details === 'object' ? l.details.status : '') || l.status || 'Success';
        return String(rowStatus).toLowerCase() === sq;
      });
    }

    if (fromTs && !isNaN(fromTs)) {
      filtered = filtered.filter((l) => new Date(l.createdAt || l.timestamp).getTime() >= fromTs);
    }
    if (toTs && !isNaN(toTs)) {
      filtered = filtered.filter((l) => new Date(l.createdAt || l.timestamp).getTime() <= toTs);
    }

    if (search) {
      const q = String(search).toLowerCase();
      filtered = filtered.filter((l) => {
        const u = l.userId ? userMap[l.userId] : null;
        const rowUrl = (l.details && typeof l.details === 'object' ? l.details.url : '') || l.url || '';
        return (
          (l.action && l.action.toLowerCase().includes(q)) ||
          (u && u.name && u.name.toLowerCase().includes(q)) ||
          (u && u.email && u.email.toLowerCase().includes(q)) ||
          (l.ipAddress && l.ipAddress.toLowerCase().includes(q)) ||
          (l.sessionId && l.sessionId.toLowerCase().includes(q)) ||
          String(rowUrl).toLowerCase().includes(q)
        );
      });
    }

    const dir = String(sortOrder).toLowerCase() === 'asc' ? 1 : -1;
    filtered.sort((a, b) => {
      if (sortBy === 'user') {
        const na = (a.userId && userMap[a.userId]?.name) || 'System User';
        const nb = (b.userId && userMap[b.userId]?.name) || 'System User';
        return na.localeCompare(nb) * dir;
      }
      if (sortBy === 'actionType') {
        return String(a.action || '').localeCompare(String(b.action || '')) * dir;
      }
      const ta = new Date(a.createdAt || a.timestamp || 0).getTime();
      const tb = new Date(b.createdAt || b.timestamp || 0).getTime();
      return (ta - tb) * dir;
    });

    const total = filtered.length;
    const paginated = filtered.slice(skip, skip + limitNum);

    const formattedLogs = paginated.map((l) => {
      const u = l.userId ? userMap[l.userId] : null;
      const rowStatus = (l.details && typeof l.details === 'object' ? l.details.status : '') || l.status || 'Success';
      return {
        id: l.id,
        logId: l.id,
        userId: l.userId || (u ? u.id : null),
        userName: u ? u.name : l.userName || 'System User',
        email: u ? u.email : l.email || 'N/A',
        role: u ? u.role : 'customer',
        actionType: l.action || 'system_event',
        url: (l.details && typeof l.details === 'object' ? l.details.url : '') || l.url || '/admin',
        method: (l.details && typeof l.details === 'object' ? l.details.method : '') || l.method || 'POST',
        timestamp: l.createdAt ? l.createdAt.toISOString() : new Date().toISOString(),
        ipAddress: normalizeIp(l.ipAddress),
        device: l.userAgent || l.device || 'Desktop',
        status: String(rowStatus).toLowerCase() === 'failed' ? 'Failed' : 'Success',
        sessionId: l.sessionId || null,
      };
    });

    const actionTypesSet = new Set(allLogs.map((l) => l.action).filter(Boolean));

    res.json({
      success: true,
      logs: formattedLogs,
      filters: {
        actionTypes: Array.from(actionTypesSet),
      },
      pagination: {
        page: pageNum,
        limit: limitNum,
        total,
        totalPages: Math.ceil(total / limitNum) || 1,
      },
    });
  } catch (error) {
    console.error('getAdminLogs error:', error);
    res.status(500).json({ message: 'Failed to fetch activity logs', error: error.message });
  }
};

const createActivityLog = async (req, res) => {
  try {
    const { actionType, url, method, status } = req.body || {};
    const ipAddress = extractClientIp(req);
    const created = await prisma.activityLog.create({
      data: {
        id: `log_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`,
        userId: req.user ? req.user.id : null,
        action: actionType || 'system_event',
        details: { url, method, status },
        url: url ? String(url).slice(0, 500) : null,
        method: method ? String(method).slice(0, 20) : null,
        status: status ? String(status).slice(0, 32) : 'Success',
        ipAddress,
        userAgent: req.get('User-Agent') || null,
      },
    });
    res.status(201).json({ success: true, logId: created.id });
  } catch (err) {
    res.status(500).json({ message: 'Failed to create activity log' });
  }
};

/**
 * GET /api/admin/logs/clicks
 * IP-based distinct click analytics & traffic attribution intelligence
 * (Paid Ads, Organic Google, AI Search / ChatGPT, Instagram, Facebook, Pinterest, WhatsApp, Referral, Direct)
 */
const getClickAnalytics = async (req, res) => {
  try {
    await ensureTrafficClickLogsTable().catch(() => {});

    const {
      preset = '7d',
      dateFrom = '',
      dateTo = '',
      channelCategory = 'all',
      source = 'all',
      search = '',
      ip = '',
      page = 1,
      limit = 25,
    } = req.query;

    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const limitNum = Math.min(200, Math.max(1, parseInt(limit, 10) || 25));
    const { start, end } = resolveDateWindow(preset, dateFrom, dateTo);

    // 1. Primary source: traffic_click_logs (captures real IP + full attribution)
    const whereClauses = ['"isBot" = FALSE'];
    const params = [];
    if (start) {
      params.push(start);
      whereClauses.push(`"clickedAt" >= $${params.length}`);
    }
    if (end) {
      params.push(end);
      whereClauses.push(`"clickedAt" <= $${params.length}`);
    }

    const clickRows = await prisma.$queryRawUnsafe(
      `SELECT
        "id", "ipAddress", "visitorId", "sessionId", "userId", "eventType",
        "channelCategory", "source", "medium", "campaign", "term", "content",
        "clickIdType", "clickId", "referrer", "referrerHost", "landingPage",
        "path", "fullUrl", "device", "browser", "os", "clickedAt"
      FROM "traffic_click_logs"
      WHERE ${whereClauses.join(' AND ')}
      ORDER BY "clickedAt" DESC
      LIMIT 15000`,
      ...params
    ).catch(() => []);

    const records = [];
    const loggedSessionIds = new Set();

    for (const row of clickRows || []) {
      const pathVal = row.path || row.landingPage || '/';
      if (INTERNAL_PATH_RE.test(pathVal)) continue;
      if (row.sessionId) loggedSessionIds.add(row.sessionId);
      records.push({
        id: row.id,
        ipAddress: normalizeIp(row.ipAddress),
        visitorId: row.visitorId || null,
        sessionId: row.sessionId || null,
        eventType: row.eventType || 'page_view',
        channelCategory: row.channelCategory || 'Direct',
        source: row.source || 'Direct',
        medium: row.medium || 'direct',
        campaign: row.campaign || null,
        term: row.term || null,
        content: row.content || null,
        clickIdType: row.clickIdType || null,
        clickId: row.clickId || null,
        referrer: row.referrer || null,
        referrerHost: row.referrerHost || null,
        landingPage: row.landingPage || pathVal,
        path: pathVal,
        fullUrl: row.fullUrl || pathVal,
        device: row.device || 'Desktop',
        browser: row.browser || 'Unknown',
        os: row.os || 'Unknown',
        clickedAt: row.clickedAt ? new Date(row.clickedAt).toISOString() : new Date().toISOString(),
        recordOrigin: 'click_tracker',
      });
    }

    // 2. Historical blend: include pre-existing analytics_sessions (not already in traffic_click_logs)
    // and public page_visit ActivityLogs with real IPs so historical date ranges also work seamlessly
    try {
      const sessWhere = [];
      const sessParams = [];
      if (start) {
        sessParams.push(start);
        sessWhere.push(`"startedAt" >= $${sessParams.length}`);
      }
      if (end) {
        sessParams.push(end);
        sessWhere.push(`"startedAt" <= $${sessParams.length}`);
      }
      const sessSql = `
        SELECT "id", "visitorId", "ipAddress", "landingPage", "currentPath", "referrer",
               "trafficSource", "trafficMedium", "utmSource", "utmMedium", "utmCampaign",
               "utmTerm", "utmContent", "device", "browser", "os", "startedAt"
        FROM "analytics_sessions"
        ${sessWhere.length ? `WHERE ${sessWhere.join(' AND ')}` : ''}
        ORDER BY "startedAt" DESC
        LIMIT 5000
      `;
      const sessions = await prisma.$queryRawUnsafe(sessSql, ...sessParams).catch(() => []);

      for (const s of sessions || []) {
        if (!s || loggedSessionIds.has(s.id)) continue;
        const landing = s.landingPage || s.currentPath || '/';
        if (INTERNAL_PATH_RE.test(landing)) continue;

        const attr = classifyTrafficSource({
          url: landing,
          referrer: s.referrer || '',
          utmSource: s.utmSource || '',
          utmMedium: s.utmMedium || '',
          utmCampaign: s.utmCampaign || '',
          utmTerm: s.utmTerm || '',
          utmContent: s.utmContent || '',
          fallbackSource: s.trafficSource || '',
        });

        // Use real ipAddress when recorded; otherwise distinct visitorId token so historical sessions still group accurately
        const ipVal = s.ipAddress
          ? normalizeIp(s.ipAddress)
          : s.visitorId
            ? `Visitor (${String(s.visitorId).slice(-8)})`
            : 'Unknown';

        records.push({
          id: `sess_${s.id}`,
          ipAddress: ipVal,
          visitorId: s.visitorId || null,
          sessionId: s.id,
          eventType: 'session_visit',
          channelCategory: attr.channelCategory,
          source: attr.source,
          medium: attr.medium,
          campaign: attr.campaign,
          term: attr.term,
          content: attr.content,
          clickIdType: attr.clickIdType,
          clickId: attr.clickId,
          referrer: s.referrer || null,
          referrerHost: attr.referrerHost,
          landingPage: landing,
          path: s.currentPath || landing,
          fullUrl: landing,
          device: s.device || 'Desktop',
          browser: s.browser || 'Unknown',
          os: s.os || 'Unknown',
          clickedAt: s.startedAt ? new Date(s.startedAt).toISOString() : new Date().toISOString(),
          recordOrigin: 'historical_session',
        });
      }
    } catch {
      // Non-blocking historical blend
    }

    // 3. Also blend public storefront page_visit ActivityLogs with IP addresses if no traffic_click_logs exist for that window
    try {
      const actWhere = {
        action: { in: ['page_visit', 'PAGE_VISIT', 'page_view'] },
      };
      if (start || end) {
        actWhere.createdAt = {};
        if (start) actWhere.createdAt.gte = start;
        if (end) actWhere.createdAt.lte = end;
      }
      const actLogs = await prisma.activityLog.findMany({
        where: actWhere,
        orderBy: { createdAt: 'desc' },
        take: 3000,
      });

      // Avoid double-counting when traffic_click_logs already captured the same IP+path within 5 seconds
      const existingSignature = new Set(
        records.map((r) => `${r.ipAddress}|${r.path}|${Math.floor(new Date(r.clickedAt).getTime() / 5000)}`)
      );

      for (const l of actLogs || []) {
        const rawUrl = (l.details && typeof l.details === 'object' ? l.details.url : '') || l.url || '/';
        const cleanPath = String(rawUrl).split('?')[0] || '/';
        if (INTERNAL_PATH_RE.test(cleanPath)) continue;
        const ipVal = normalizeIp(l.ipAddress);
        const ts = l.createdAt ? new Date(l.createdAt) : new Date();
        const sig = `${ipVal}|${cleanPath}|${Math.floor(ts.getTime() / 5000)}`;
        if (existingSignature.has(sig)) continue;
        existingSignature.add(sig);

        const uaInfo = parseUserAgentDetails(l.userAgent || l.device || '');
        const attr = classifyTrafficSource({
          url: rawUrl,
          userAgent: l.userAgent || '',
        });

        records.push({
          id: `act_${l.id}`,
          ipAddress: ipVal,
          visitorId: null,
          sessionId: l.sessionId || null,
          eventType: 'page_visit',
          channelCategory: attr.channelCategory,
          source: attr.source,
          medium: attr.medium,
          campaign: attr.campaign,
          term: attr.term,
          content: attr.content,
          clickIdType: attr.clickIdType,
          clickId: attr.clickId,
          referrer: null,
          referrerHost: attr.referrerHost,
          landingPage: cleanPath,
          path: cleanPath,
          fullUrl: rawUrl,
          device: uaInfo.device,
          browser: uaInfo.browser,
          os: uaInfo.os,
          clickedAt: ts.toISOString(),
          recordOrigin: 'activity_log',
        });
      }
    } catch {
      // Non-blocking activity log blend
    }

    // Sort all combined records newest first
    records.sort((a, b) => new Date(b.clickedAt).getTime() - new Date(a.clickedAt).getTime());

    // Build filter option lists BEFORE applying source/channel/search filters
    const availableSources = Array.from(new Set(records.map((r) => r.source))).sort();
    const availableChannels = Array.from(new Set(records.map((r) => r.channelCategory))).sort();

    // Apply user filters
    let filtered = records;
    if (channelCategory && channelCategory !== 'all') {
      const target = String(channelCategory).toLowerCase();
      filtered = filtered.filter((r) => r.channelCategory.toLowerCase() === target);
    }
    if (source && source !== 'all') {
      const target = String(source).toLowerCase();
      filtered = filtered.filter((r) => r.source.toLowerCase() === target);
    }
    if (ip && String(ip).trim()) {
      const targetIp = String(ip).trim().toLowerCase();
      filtered = filtered.filter((r) => r.ipAddress.toLowerCase() === targetIp);
    }
    if (search && String(search).trim()) {
      const q = String(search).trim().toLowerCase();
      filtered = filtered.filter(
        (r) =>
          r.ipAddress.toLowerCase().includes(q) ||
          r.source.toLowerCase().includes(q) ||
          r.channelCategory.toLowerCase().includes(q) ||
          (r.path && r.path.toLowerCase().includes(q)) ||
          (r.landingPage && r.landingPage.toLowerCase().includes(q)) ||
          (r.campaign && r.campaign.toLowerCase().includes(q)) ||
          (r.referrer && r.referrer.toLowerCase().includes(q))
      );
    }

    // Aggregate metrics from filtered dataset
    const ipAggMap = new Map();
    const channelMap = new Map();
    const sourceMap = new Map();
    const dailyMap = new Map();
    const landingMap = new Map();
    const deviceMap = new Map();

    for (const r of filtered) {
      const ipKey = r.ipAddress || 'Unknown';
      if (!ipAggMap.has(ipKey)) {
        ipAggMap.set(ipKey, {
          ipAddress: ipKey,
          totalClicks: 0,
          sources: new Set(),
          channels: new Set(),
          campaigns: new Set(),
          primarySource: r.source,
          channelCategory: r.channelCategory,
          medium: r.medium,
          firstSeen: r.clickedAt,
          lastSeen: r.clickedAt,
          landingPage: r.landingPage,
          lastPath: r.path,
          device: r.device,
          browser: r.browser,
          os: r.os,
          referrer: r.referrer,
          clickIdType: r.clickIdType,
        });
      }
      const ipEntry = ipAggMap.get(ipKey);
      ipEntry.totalClicks += 1;
      ipEntry.sources.add(r.source);
      ipEntry.channels.add(r.channelCategory);
      if (r.campaign) ipEntry.campaigns.add(r.campaign);
      if (r.clickedAt < ipEntry.firstSeen) {
        ipEntry.firstSeen = r.clickedAt;
        ipEntry.landingPage = r.landingPage;
        // Prefer non-direct attribution from the entry click
        if (r.channelCategory !== 'Direct') {
          ipEntry.primarySource = r.source;
          ipEntry.channelCategory = r.channelCategory;
          ipEntry.medium = r.medium;
          ipEntry.referrer = r.referrer;
          ipEntry.clickIdType = r.clickIdType;
        }
      }
      if (r.clickedAt > ipEntry.lastSeen) {
        ipEntry.lastSeen = r.clickedAt;
        ipEntry.lastPath = r.path;
      }

      // Channel breakdown
      if (!channelMap.has(r.channelCategory)) {
        channelMap.set(r.channelCategory, { channelCategory: r.channelCategory, totalClicks: 0, ips: new Set() });
      }
      const ch = channelMap.get(r.channelCategory);
      ch.totalClicks += 1;
      ch.ips.add(ipKey);

      // Source breakdown
      const srcKey = `${r.source}||${r.channelCategory}`;
      if (!sourceMap.has(srcKey)) {
        sourceMap.set(srcKey, {
          source: r.source,
          channelCategory: r.channelCategory,
          medium: r.medium,
          totalClicks: 0,
          ips: new Set(),
        });
      }
      const sr = sourceMap.get(srcKey);
      sr.totalClicks += 1;
      sr.ips.add(ipKey);

      // Daily trend (IST date YYYY-MM-DD)
      const istDate = new Date(new Date(r.clickedAt).getTime() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
      if (!dailyMap.has(istDate)) {
        dailyMap.set(istDate, {
          date: istDate,
          totalClicks: 0,
          ips: new Set(),
          paidAds: 0,
          organic: 0,
          aiSearch: 0,
          social: 0,
          direct: 0,
        });
      }
      const d = dailyMap.get(istDate);
      d.totalClicks += 1;
      d.ips.add(ipKey);
      if (r.channelCategory === 'Paid Ads') d.paidAds += 1;
      else if (r.channelCategory === 'Organic Search') d.organic += 1;
      else if (r.channelCategory === 'AI Search') d.aiSearch += 1;
      else if (r.channelCategory === 'Social Media' || r.channelCategory === 'Messaging') d.social += 1;
      else d.direct += 1;

      // Landing page breakdown
      const lp = r.landingPage || '/';
      if (!landingMap.has(lp)) {
        landingMap.set(lp, { path: lp, totalClicks: 0, ips: new Set(), sourceCounts: new Map() });
      }
      const lEntry = landingMap.get(lp);
      lEntry.totalClicks += 1;
      lEntry.ips.add(ipKey);
      lEntry.sourceCounts.set(r.source, (lEntry.sourceCounts.get(r.source) || 0) + 1);

      // Device breakdown
      const dev = r.device || 'Desktop';
      if (!deviceMap.has(dev)) {
        deviceMap.set(dev, { device: dev, totalClicks: 0, ips: new Set() });
      }
      const dv = deviceMap.get(dev);
      dv.totalClicks += 1;
      dv.ips.add(ipKey);
    }

    const totalClicks = filtered.length;
    const uniqueIpClicks = ipAggMap.size;

    const getChannelCounts = (cat) => {
      const entry = channelMap.get(cat);
      return { total: entry ? entry.totalClicks : 0, uniqueIps: entry ? entry.ips.size : 0 };
    };

    const paid = getChannelCounts('Paid Ads');
    const organic = getChannelCounts('Organic Search');
    const ai = getChannelCounts('AI Search');
    const socialOnly = getChannelCounts('Social Media');
    const messaging = getChannelCounts('Messaging');
    const direct = getChannelCounts('Direct');
    const referral = getChannelCounts('Referral');

    const socialIps = new Set([
      ...(channelMap.get('Social Media')?.ips || []),
      ...(channelMap.get('Messaging')?.ips || []),
    ]);

    const channelBreakdown = Array.from(channelMap.values())
      .map((c) => ({
        channelCategory: c.channelCategory,
        totalClicks: c.totalClicks,
        uniqueIps: c.ips.size,
        sharePercent: uniqueIpClicks > 0 ? Math.round((c.ips.size / uniqueIpClicks) * 1000) / 10 : 0,
      }))
      .sort((a, b) => b.uniqueIps - a.uniqueIps || b.totalClicks - a.totalClicks);

    const sourceBreakdown = Array.from(sourceMap.values())
      .map((s) => ({
        source: s.source,
        channelCategory: s.channelCategory,
        medium: s.medium,
        totalClicks: s.totalClicks,
        uniqueIps: s.ips.size,
        sharePercent: uniqueIpClicks > 0 ? Math.round((s.ips.size / uniqueIpClicks) * 1000) / 10 : 0,
      }))
      .sort((a, b) => b.uniqueIps - a.uniqueIps || b.totalClicks - a.totalClicks);

    const dailyTrend = Array.from(dailyMap.values())
      .map((d) => ({
        date: d.date,
        totalClicks: d.totalClicks,
        uniqueIps: d.ips.size,
        paidAds: d.paidAds,
        organic: d.organic,
        aiSearch: d.aiSearch,
        social: d.social,
        direct: d.direct,
      }))
      .sort((a, b) => a.date.localeCompare(b.date));

    const topLandingPages = Array.from(landingMap.values())
      .map((l) => {
        let topSource = 'Direct';
        let maxCount = 0;
        for (const [src, cnt] of l.sourceCounts.entries()) {
          if (cnt > maxCount) {
            maxCount = cnt;
            topSource = src;
          }
        }
        return {
          path: l.path,
          totalClicks: l.totalClicks,
          uniqueIps: l.ips.size,
          topSource,
        };
      })
      .sort((a, b) => b.uniqueIps - a.uniqueIps || b.totalClicks - a.totalClicks)
      .slice(0, 10);

    const deviceBreakdown = Array.from(deviceMap.values())
      .map((d) => ({
        device: d.device,
        totalClicks: d.totalClicks,
        uniqueIps: d.ips.size,
      }))
      .sort((a, b) => b.uniqueIps - a.uniqueIps);

    const allIpSummary = Array.from(ipAggMap.values())
      .map((entry) => ({
        ipAddress: entry.ipAddress,
        totalClicks: entry.totalClicks,
        primarySource: entry.primarySource,
        channelCategory: entry.channelCategory,
        medium: entry.medium,
        sources: Array.from(entry.sources),
        channels: Array.from(entry.channels),
        campaigns: Array.from(entry.campaigns),
        firstSeen: entry.firstSeen,
        lastSeen: entry.lastSeen,
        landingPage: entry.landingPage,
        lastPath: entry.lastPath,
        device: entry.device,
        browser: entry.browser,
        os: entry.os,
        referrer: entry.referrer,
        clickIdType: entry.clickIdType,
      }))
      .sort((a, b) => new Date(b.lastSeen).getTime() - new Date(a.lastSeen).getTime());

    const skip = (pageNum - 1) * limitNum;
    const paginatedClicks = filtered.slice(skip, skip + limitNum).map((r) => ({
      ...r,
      ipClickCount: ipAggMap.get(r.ipAddress)?.totalClicks || 1,
    }));
    const paginatedIpSummary = allIpSummary.slice(skip, skip + limitNum);

    res.json({
      success: true,
      range: {
        preset: dateFrom || dateTo ? 'custom' : preset,
        start: start ? start.toISOString() : null,
        end: end ? end.toISOString() : null,
      },
      summary: {
        totalClicks,
        uniqueIpClicks,
        repeatIpClicks: Math.max(0, totalClicks - uniqueIpClicks),
        avgClicksPerIp: uniqueIpClicks > 0 ? Math.round((totalClicks / uniqueIpClicks) * 10) / 10 : 0,
        paidAdClicks: paid.total,
        paidAdUniqueIps: paid.uniqueIps,
        organicSearchClicks: organic.total,
        organicUniqueIps: organic.uniqueIps,
        aiSearchClicks: ai.total,
        aiUniqueIps: ai.uniqueIps,
        socialClicks: socialOnly.total + messaging.total,
        socialUniqueIps: socialIps.size,
        directClicks: direct.total,
        directUniqueIps: direct.uniqueIps,
        referralClicks: referral.total,
        referralUniqueIps: referral.uniqueIps,
      },
      channelBreakdown,
      sourceBreakdown,
      dailyTrend,
      topLandingPages,
      deviceBreakdown,
      ipSummary: paginatedIpSummary,
      ipPagination: {
        page: pageNum,
        limit: limitNum,
        total: allIpSummary.length,
        totalPages: Math.ceil(allIpSummary.length / limitNum) || 1,
      },
      clicks: paginatedClicks,
      pagination: {
        page: pageNum,
        limit: limitNum,
        total: filtered.length,
        totalPages: Math.ceil(filtered.length / limitNum) || 1,
      },
      filters: {
        availableSources,
        availableChannels,
      },
    });
  } catch (error) {
    console.error('getClickAnalytics error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to load click & traffic analytics',
      error: error.message,
    });
  }
};

module.exports = {
  getAdminLogs,
  createActivityLog,
  getClickAnalytics,
};
