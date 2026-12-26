const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const morgan = require('morgan');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const fs = require('node:fs');
const path = require('node:path');
require('dotenv').config();

const errorHandler = require('./middleware/errorHandler');
const { authRequired } = require('./middleware/auth');

const app = express();
const PORT = process.env.PORT || 5000;
const isProd = process.env.NODE_ENV === 'production';

// Security headers (CSP allows local self-hosted scripts/styles/workers in air-gapped mode)
app.use(helmet({
  contentSecurityPolicy: false,
  crossOriginEmbedderPolicy: false
}));

// CORS — restrict to configured origin(s) and local dev loopback in non-production
const configuredOrigins = (process.env.CORS_ORIGIN || '')
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean);

app.use(cors({
  origin: (origin, cb) => {
    if (!origin) return cb(null, true);
    if (configuredOrigins.includes(origin)) return cb(null, true);
    if (!isProd && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) {
      return cb(null, true);
    }
    return cb(new Error('Not allowed by CORS'));
  },
  credentials: true
}));

// Rate limiting
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: isProd ? 300 : 2000,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests, please try again later' }
});
app.use('/api/', limiter);

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  message: { error: 'Too many auth attempts' }
});
app.use('/api/auth/login', authLimiter);
app.use('/api/auth/register', authLimiter);

app.use(express.json({ limit: '2mb' }));
app.use(morgan(isProd ? 'combined' : 'dev'));

const MONGO_URI = process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/air_gapped_verifier';

async function connectDB(uri = MONGO_URI) {
  try {
    await mongoose.connect(uri);
    console.log('MongoDB connected (air-gapped mode)');
  } catch (err) {
    console.error('MongoDB connection error:', err.message);
  }
}

// Public routes
app.use('/api/auth', require('./routes/auth'));
app.use('/api/docs', require('./routes/docs'));

app.get('/api/health', (req, res) => {
  const mongoConnected = mongoose.connection.readyState === 1;
  res.status(mongoConnected ? 200 : 503).json({
    status: mongoConnected ? 'ok' : 'degraded',
    mode: 'air-gapped',
    version: '2.0.0',
    timestamp: new Date().toISOString(),
    mongo: mongoConnected ? 'connected' : 'disconnected'
  });
});

// Protected API routes (require valid access JWT)
app.use('/api/projects', authRequired, require('./routes/projects'));
app.use('/api/findings', authRequired, require('./routes/findings'));
app.use('/api/scans', authRequired, require('./routes/scans'));
app.use('/api/transpilation', authRequired, require('./routes/transpilation'));
app.use('/api/wcet', authRequired, require('./routes/wcet'));
app.use('/api/settings', authRequired, require('./routes/settings'));
app.use('/api/reports', authRequired, require('./routes/reports'));
app.use('/api/dashboard', authRequired, require('./routes/dashboard'));
app.use('/api/audit', authRequired, require('./routes/audit'));

// Serve React build in single-origin production mode if present
const clientBuildDir = path.join(__dirname, '../client/build');
if (isProd && fs.existsSync(path.join(clientBuildDir, 'index.html'))) {
  app.use(express.static(clientBuildDir));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api')) return next();
    res.sendFile(path.join(clientBuildDir, 'index.html'));
  });
}

app.get('/', (req, res) => {
  res.json({ message: 'AEGIS Air-Gapped Formal Verification & C-to-Rust Modernization API', version: '2.0.0' });
});

// 404
app.use((req, res) => {
  res.status(404).json({ error: 'Not found' });
});

// Central error handler
app.use(errorHandler);

if (require.main === module) {
  connectDB();
  app.listen(PORT, () => {
    console.log(`Server listening on port ${PORT} (air-gapped mode)`);
  });
}

module.exports = { app, connectDB };
