const express = require('express');
const { z } = require('zod');
const Project = require('../models/Project');
const { requireRole } = require('../middleware/rbac');
const { validateBody, validateObjectId } = require('../middleware/validate');
const { recordAudit } = require('../services/auditLogger');

const router = express.Router();

const fileItemSchema = z.object({
  path: z.string().trim().min(1).max(300).refine((p) => !p.includes('..'), 'Invalid file path'),
  name: z.string().trim().min(1).max(120),
  language: z.enum(['c', 'cpp', 'rust', 'h', 'unknown']).default('c'),
  content: z.string().max(512 * 1024).default(''),
  size: z.number().int().min(0).optional(),
  riskScore: z.number().min(0).max(100).optional()
});

const createProjectSchema = z.object({
  name: z.string().trim().min(1, 'name and rootPath are required').max(120),
  description: z.string().max(500).optional(),
  rootPath: z.string().trim().min(1, 'name and rootPath are required').max(300),
  language: z.enum(['c', 'cpp', 'mixed', 'rust']).default('c'),
  files: z.array(fileItemSchema).max(100).optional()
});

const updateProjectSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  description: z.string().max(500).optional(),
  language: z.enum(['c', 'cpp', 'mixed', 'rust']).optional(),
  files: z.array(fileItemSchema).max(100).optional()
});

router.get('/', async (req, res, next) => {
  try {
    const projects = await Project.find().sort({ updatedAt: -1 });
    res.json(projects);
  } catch (err) {
    next(err);
  }
});

router.get('/:id', validateObjectId('id'), async (req, res, next) => {
  try {
    const project = await Project.findById(req.params.id);
    if (!project) return res.status(404).json({ error: 'Project not found' });
    res.json(project);
  } catch (err) {
    next(err);
  }
});

router.post('/', requireRole('admin', 'analyst'), validateBody(createProjectSchema), async (req, res, next) => {
  try {
    const { name, description, rootPath, language, files } = req.body;
    if (rootPath.includes('..')) {
      return res.status(400).json({ error: 'Invalid rootPath' });
    }

    const normalizedFiles = (files || []).map((f) => ({
      ...f,
      size: f.size ?? Buffer.byteLength(f.content || '', 'utf8')
    }));

    const project = await Project.create({
      name,
      description,
      rootPath,
      language,
      files: normalizedFiles,
      status: 'imported',
      createdBy: req.user?.id
    });

    await recordAudit(req, 'project.create', 'project', project._id, {
      name: project.name,
      fileCount: normalizedFiles.length
    });

    res.status(201).json(project);
  } catch (err) {
    next(err);
  }
});

router.put('/:id', validateObjectId('id'), requireRole('admin', 'analyst'), validateBody(updateProjectSchema), async (req, res, next) => {
  try {
    const project = await Project.findByIdAndUpdate(req.params.id, req.body, { new: true });
    if (!project) return res.status(404).json({ error: 'Project not found' });
    await recordAudit(req, 'project.update', 'project', project._id, { fields: Object.keys(req.body) });
    res.json(project);
  } catch (err) {
    next(err);
  }
});

router.delete('/:id', validateObjectId('id'), requireRole('admin'), async (req, res, next) => {
  try {
    const project = await Project.findOneAndDelete({ _id: req.params.id });
    if (!project) return res.status(404).json({ error: 'Project not found' });
    await recordAudit(req, 'project.delete', 'project', project._id, { name: project.name });
    res.json({ message: 'Project and related data deleted', id: project._id });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
