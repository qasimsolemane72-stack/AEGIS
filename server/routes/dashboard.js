const express = require('express');
const Project = require('../models/Project');
const Scan = require('../models/Scan');
const Finding = require('../models/Finding');
const WCET = require('../models/WCET');

const router = express.Router();

router.get('/', async (req, res, next) => {
  try {
    const [projects, latestScans, openFindings, severityCounts, statusCounts, latestWcet] = await Promise.all([
      Project.find().sort({ updatedAt: -1 }).limit(5),
      Scan.find().sort({ createdAt: -1 }).limit(10).populate('projectId', 'name'),
      Finding.find({ status: 'open' }).sort({ severityRank: 1, confidence: -1 }).limit(10),
      Finding.aggregate([
        { $match: { status: 'open' } },
        { $group: { _id: '$severity', count: { $sum: 1 } } }
      ]),
      Finding.aggregate([
        { $group: { _id: '$status', count: { $sum: 1 } } }
      ]),
      WCET.find().sort({ createdAt: -1 }).limit(5)
    ]);

    const severityMap = { critical: 0, high: 0, medium: 0, low: 0, info: 0 };
    severityCounts.forEach((s) => { severityMap[s._id] = s.count; });

    const statusMap = {};
    statusCounts.forEach((s) => { statusMap[s._id] = s.count; });

    const totalOpen = Object.values(severityMap).reduce((a, b) => a + b, 0);
    const avgRisk = projects.length
      ? Math.round(projects.reduce((sum, p) => sum + (p.riskScore || 0), 0) / projects.length)
      : 0;

    // Dynamic False Positive Rate computed from triaged findings or latest completed scan
    const triagedTotal = (statusMap.false_positive || 0) + (statusMap.accepted || 0) + (statusMap.fixed || 0);
    const latestCompletedScan = latestScans.find((s) => s.status === 'completed');
    const fpRate = triagedTotal > 0
      ? Number(((statusMap.false_positive || 0) / triagedTotal).toFixed(3))
      : (latestCompletedScan?.summary?.fpRate ?? 0);

    // Dynamic WCET Compliance computed across functions in latest WCET runs
    let wcetPass = 0;
    let wcetTotal = 0;
    for (const run of latestWcet) {
      for (const fn of run.functions || []) {
        wcetTotal++;
        if (fn.status === 'pass') wcetPass++;
      }
    }
    const wcetCompliance = wcetTotal > 0 ? Number((wcetPass / wcetTotal).toFixed(3)) : 0;

    const scanTrend = latestScans
      .filter((s) => s.status === 'completed')
      .slice(0, 7)
      .reverse()
      .map((s) => ({
        label: new Date(s.completedAt || s.createdAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }),
        riskScore: s.summary?.riskScore ?? 0,
        findings: s.summary?.totalFindings ?? 0
      }));

    const runningScan = await Scan.findOne({ status: 'running' }).sort({ createdAt: -1 });

    res.json({
      riskScore: avgRisk,
      severityBreakdown: severityMap,
      totalOpenFindings: totalOpen,
      fpRate,
      wcetCompliance,
      scanTrend,
      recentProjects: projects,
      recentScans: latestScans.slice(0, 5),
      recentFindings: openFindings,
      pipelineStatus: runningScan ? runningScan.pipeline : null,
      runningScanId: runningScan?._id || null
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
