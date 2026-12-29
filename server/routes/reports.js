const express = require('express');
const { z } = require('zod');
const Scan = require('../models/Scan');
const Finding = require('../models/Finding');
const Project = require('../models/Project');
const WCET = require('../models/WCET');
const { requireRole } = require('../middleware/rbac');
const { validateBody } = require('../middleware/validate');
const { recordAudit } = require('../services/auditLogger');

const router = express.Router();

const PRE_CERTIFICATION_NOTICE =
  'Pre-Certification Verification Artifact — Aligned with DO-178C / IEC 62304 / PCI-DSS workflows. Not a formally qualified certification tool.';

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

    const [latestScan, findings, latestWcet] = await Promise.all([
      Scan.findOne({ projectId }).sort({ createdAt: -1 }),
      Finding.find({ projectId }),
      WCET.findOne({ projectId }).sort({ createdAt: -1 })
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
      complianceStatus: 'PRE_CERTIFICATION_ARTIFACT',
      certificationDisclaimer: PRE_CERTIFICATION_NOTICE,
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
      timingAndHardware: latestWcet ? {
        mode: latestWcet.mode,
        timingMethod: latestWcet.timingMethod,
        staticHeuristicCycles: latestWcet.staticHeuristicCycles,
        hilObservedMaxUs: latestWcet.hilObservedMaxUs,
        hilObservedJitterUs: latestWcet.hilObservedJitterUs,
        hardwareAttestation: latestWcet.hardwareAttestation || null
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
        complianceStatus: 'PRE_CERTIFICATION_ARTIFACT',
        mappings: getMandateMappings(template)
      }
    };

    await recordAudit(req, 'report.generate', 'report', project._id, {
      template,
      format,
      complianceStatus: report.complianceStatus,
      hardwareAttestation: report.timingAndHardware?.hardwareAttestation || null
    });
    res.json(report);
  } catch (err) {
    next(err);
  }
});

router.getMandateMappings = getMandateMappings;

module.exports = router;
