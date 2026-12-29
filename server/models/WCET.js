const mongoose = require('mongoose');

const FunctionWCETSchema = new mongoose.Schema({
  functionName: String,
  filePath: String,
  wcetCycles: Number,
  deadlineCycles: Number,
  status: { type: String, enum: ['pass', 'fail', 'unknown'], default: 'unknown' },
  margin: Number
});

const HardwareAttestationSchema = new mongoose.Schema({
  deviceId: String,
  publicKeyFingerprint: String,
  signatureHex: String,
  physicalSignOff: Boolean,
  digestSha256: String,
  timestamp: String
}, { _id: false });

const WCETSchema = new mongoose.Schema({
  projectId: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', required: true, index: true },
  architecture: { type: String, default: 'x86_64' },
  mode: { type: String, enum: ['hil_silicon', 'software_simulated'], default: 'software_simulated' },
  timingMethod: { type: String, enum: ['STATIC_HEURISTIC', 'OBSERVED_HIGH_WATER_MARK'], default: 'STATIC_HEURISTIC' },
  staticHeuristicCycles: { type: Number, default: 0 },
  hilObservedMaxUs: { type: Number, default: null },
  hilObservedJitterUs: { type: Number, default: null },
  hardwareAttestation: { type: HardwareAttestationSchema, default: null },
  functions: [FunctionWCETSchema],
  overallStatus: { type: String, enum: ['pass', 'fail', 'partial'], default: 'partial' }
}, { timestamps: true });

module.exports = mongoose.model('WCET', WCETSchema);
