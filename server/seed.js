require('dotenv').config();
const mongoose = require('mongoose');
const Project = require('./models/Project');
const Scan = require('./models/Scan');
const Finding = require('./models/Finding');
const Settings = require('./models/Settings');
const Transpilation = require('./models/Transpilation');
const WCET = require('./models/WCET');
const User = require('./models/User');
const { analyzeProject } = require('./services/analyzer');
const { runTranspilationPipeline } = require('./services/transpiler');
const { estimateProjectWCET } = require('./services/wcetEstimator');

const MONGO_URI = process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/air_gapped_verifier';

const CONTROL_LOOP_C = `#include <string.h>
#include <stdlib.h>

#define SENSOR_BUF_SIZE 64

void process_sensor_packet(char *sensor_buf, const char *incoming, int packet_len) {
    memcpy(sensor_buf, incoming, packet_len);
}

int allocate_telemetry_frame(int samples) {
    size_t bytes = samples * sizeof(double);
    char *frame = malloc(bytes);
    frame[0] = 1;
    free(frame);
    return frame[0];
}
`;

const COMMS_C = `#include <stdio.h>
#include <string.h>

void format_status_banner(char *out, const char *msg) {
    strcpy(out, msg);
}

void write_history_slot(int *history, int idx, int value) {
    history[idx] = value;
}
`;

async function seed() {
  if (process.env.NODE_ENV === 'production') {
    const prodAdminPass = process.env.SEED_ADMIN_PASSWORD;
    if (!prodAdminPass || prodAdminPass === 'admin123' || prodAdminPass.length < 12) {
      throw new Error('Refusing to seed default weak credentials in NODE_ENV=production. Set SEED_ADMIN_PASSWORD (>=12 chars).');
    }
  }
  await mongoose.connect(MONGO_URI);
  console.log('Connected to MongoDB for seeding...');

  await Promise.all([
    Project.deleteMany({}),
    Scan.deleteMany({}),
    Finding.deleteMany({}),
    Settings.deleteMany({}),
    Transpilation.deleteMany({}),
    WCET.deleteMany({}),
    User.deleteMany({})
  ]);

  const adminPass = process.env.SEED_ADMIN_PASSWORD || 'admin123';
  const analystPass = process.env.SEED_ANALYST_PASSWORD || 'analyst123';

  await User.create([
    { username: 'admin', passwordHash: await User.hashPassword(adminPass), role: 'admin' },
    { username: 'analyst', passwordHash: await User.hashPassword(analystPass), role: 'analyst' },
    { username: 'viewer', passwordHash: await User.hashPassword('viewer123'), role: 'viewer' }
  ]);

  const project = await Project.create({
    name: 'Flight Control Firmware',
    description: 'Safety-critical C codebase for avionics control loop',
    rootPath: '/opt/projects/flight-control',
    language: 'c',
    status: 'scanned',
    files: [
      { path: 'src/control_loop.c', name: 'control_loop.c', language: 'c', content: CONTROL_LOOP_C, riskScore: 82, size: Buffer.byteLength(CONTROL_LOOP_C) },
      { path: 'src/comms.c', name: 'comms.c', language: 'c', content: COMMS_C, riskScore: 68, size: Buffer.byteLength(COMMS_C) }
    ]
  });

  await Project.create({
    name: 'Automotive ECU Core',
    description: 'ISO 26262 targeted C++ module',
    rootPath: '/opt/projects/ecu-core',
    language: 'cpp',
    status: 'imported',
    riskScore: 0,
    files: [
      {
        path: 'src/ecu_main.cpp',
        name: 'ecu_main.cpp',
        language: 'cpp',
        content: 'void can_copy(char *bus_rx, const char *payload, int len) {\n  memcpy(bus_rx, payload, len);\n}\n',
        riskScore: 0,
        size: 86
      }
    ]
  });

  const settings = await Settings.create({
    key: 'global',
    quantizationLevel: 'int8',
    hardwareProfile: 'cpu',
    z3Strictness: 'standard',
    saeAdvancedMode: false,
    offlineMode: true,
    telemetryDisabled: true,
    maxReverifyAttempts: 3
  });

  const analysis = await analyzeProject(project, settings);
  const scan = await Scan.create({
    projectId: project._id,
    scope: 'full',
    status: 'completed',
    startedAt: new Date(Date.now() - 4000),
    completedAt: new Date(),
    pipeline: {
      ast: { status: 'completed', progress: 100, completedAt: new Date() },
      gnn: { status: 'completed', progress: 100, completedAt: new Date() },
      sae: { status: 'completed', progress: 100, completedAt: new Date() },
      z3: { status: 'completed', progress: 100, completedAt: new Date() }
    },
    summary: analysis.summary
  });

  for (const f of analysis.findings) {
    await Finding.create({ ...f, scanId: scan._id });
  }

  project.lastScanId = scan._id;
  project.riskScore = analysis.summary.riskScore;
  await project.save();

  const transpiled = await runTranspilationPipeline({
    sourceCode: CONTROL_LOOP_C,
    sourceFile: 'src/control_loop.c'
  });

  await Transpilation.create({
    projectId: project._id,
    sourceFile: 'src/control_loop.c',
    sourceLanguage: 'c',
    sourceCode: CONTROL_LOOP_C,
    status: 'completed',
    progress: 100,
    ...transpiled
  });

  const wcetData = estimateProjectWCET(project, 'armv8');
  await WCET.create({ projectId: project._id, ...wcetData });

  console.log(`Seed complete: ${analysis.findings.length} Z3-verified findings, 1 transpilation with ${transpiled.repairs.length} repairs, 1 WCET run.`);
  process.exit(0);
}

seed().catch((err) => {
  console.error(err);
  process.exit(1);
});
