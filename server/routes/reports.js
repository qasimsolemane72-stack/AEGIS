const express = require('express');
const { z } = require('zod');
const Scan = require('../models/Scan');
const Finding = require('../models/Finding');
const Project = require('../models/Project');
const { requireRole } = require('../middleware/rbac');
const { validateBody } = require('../middleware/validate');
const { recordAudit } = require('../services/auditLogger');

const router = express.Router();

const reportSchema = z.object({
  projectId: z.string().regex(/^[a-fA-F0-9]{24}$/, 'Invalid projectId'),
  template: z.enum(['defense', 'automotive', 'medtech', 'financial', 'general']).default('general'),
  format: z.enum(['json', 'pdf']).default('json')
});

function getMandateMappings(template) {
  const maps = {
    defense: ['CISA BOD 22-01', 'NSA Memory Safety', 'DoD DevSecOps'],
    automotive: ['ISO 26262 ASIL', 'UNECE R155', 'AUTOSAR'],
    medtech: ['IEC 62304', 'FDA Premarket Cybersecurity', 'ISO 14971'],
    financial: ['PCI DSS', 'SOC 2', 'FFIEC'],
    general: ['CWE Top 25', 'OWASP', 'NIST SSDF']
  };
  return maps[template] || maps.general;
}

router.post('/generate', requireRole('admin', 'analyst', 'viewer'), validateBody(reportSchema), async (req, res, next) => {
  try {
    const { projectId, template, format } = req.body;
    const project = await Project.findById(projectId);
    if (!project) return res.status(404).json({ error: 'Project not found' });

    const [latestScan, findings] = await Promise.all([
      Scan.findOne({ projectId }).sort({ createdAt: -1 }),
      Finding.find({ projectId })
    ]);

    const openFindings = findings.filter((f) => f.status === 'open' || f.status === 'accepted');
    const critical = findings.filter((f) => f.severity === 'critical').length;
    const high = findings.filter((f) => f.severity === 'high').length;
    const falsePositives = findings.filter((f) => f.status === 'false_positive').length;

    const report = {
      meta: {
        generatedAt: new Date().toISOString(),
        generatedBy: req.user?.username || 'system',
        template,
        format,
        airGapped: true,
        tool: 'AEGIS — Air-Gapped Formal Verification & C-to-Rust Modernization Platform'
      },
      project: {
        name: project.name,
        riskScore: project.riskScore,
        language: project.language,
        rootPath: project.rootPath
      },
      scan: latestScan ? {
        id: latestScan._id,
        completedAt: latestScan.completedAt,
        scope: latestScan.scope,
        summary: latestScan.summary
      } : null,
      summary: {
        totalFindings: findings.length,
        critical,
        high,
        open: openFindings.length,
        fpRate: findings.length ? Number((falsePositives / findings.length).toFixed(3)) : (latestScan?.summary?.fpRate ?? 0)
      },
      findings: findings.map((f) => ({
        severity: f.severity,
        cwe: f.cwe,
        title: f.title,
        filePath: f.filePath,
        confidence: f.confidence,
        status: f.status
      })),
      mandates: getMandateMappings(template),
      compliance: {
        template,
        mappings: getMandateMappings(template)
      }
    };

    await recordAudit(req, 'report.generate', 'report', project._id, { template, format });
    res.json(report);
  } catch (err) {
    next(err);
  }
});

router.getMandateMappings = getMandateMappings;

module.exports = router;
