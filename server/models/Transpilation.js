const mongoose = require('mongoose');

const RepairItemSchema = new mongoose.Schema({
  cwe: String,
  category: String,
  title: String,
  beforeConstruct: String,
  afterConstruct: String,
  beforeLines: [Number],
  afterLines: [Number],
  explanation: String,
  verifiedBy: { type: String, default: 'ast-pattern+borrow-check' }
}, { _id: false });

const TranspilationSchema = new mongoose.Schema({
  projectId: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', required: true, index: true },
  findingId: { type: mongoose.Schema.Types.ObjectId, ref: 'Finding' },
  sourceFile: { type: String, required: true },
  sourceLanguage: { type: String, default: 'c' },
  sourceCode: String,
  rustCode: String,
  ffiShim: String,
  unsupportedConstructs: [String],
  status: {
    type: String,
    enum: ['queued', 'processing', 'completed', 'failed', 'accepted', 'rejected'],
    default: 'queued',
    index: true
  },
  borrowCheckerStatus: {
    type: String,
    enum: ['pending', 'pass', 'fail', 'warnings'],
    default: 'pending'
  },
  borrowCheckerErrors: [String],
  compilerEngine: { type: String, default: 'rust-ownership-static-verifier' },
  repairs: [RepairItemSchema],
  differentialResult: { type: mongoose.Schema.Types.Mixed, default: null },
  progress: { type: Number, default: 0 }
}, { timestamps: true });

module.exports = mongoose.model('Transpilation', TranspilationSchema);
