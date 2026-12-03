import mongoose from 'mongoose';

const MetricSetSchema = new mongoose.Schema(
  {
    requestsPerSecond: { type: Number, default: 0 },
    latencyAverage: { type: Number, default: 0 },
    latency50th: { type: Number, default: 0 },
    latency95th: { type: Number, default: 0 },
    latency99th: { type: Number, default: 0 },
    successRate: { type: Number, default: 0 },
    errors: { type: Number, default: 0 },
    timeouts: { type: Number, default: 0 },
    non2xx: { type: Number, default: 0 },
    throughputBytesPerSec: { type: Number, default: 0 },
    avgBytesPerReq: { type: Number, default: 0 },
    peakMemoryMb: { type: Number, default: 0 },
    avgCpuPercent: { type: Number, default: 0 },
    buildTimeMs: { type: Number, default: 0 },
    bootTimeMs: { type: Number, default: 0 },
    bundleSizeKb: { type: Number, default: 0 },
    tailRatio: { type: Number, default: 0 },
    lcpMs: { type: Number, default: 0 },
    fcpMs: { type: Number, default: 0 },
    cls: { type: Number, default: 0 },
    tbtMs: { type: Number, default: 0 },
    jsHeapMb: { type: Number, default: 0 },
    artifactSizeKb: { type: Number, default: 0 },
  },
  { _id: false }
);

const ABTestRunSchema = new mongoose.Schema(
  {
    runId: { type: String, index: true },
    testedAt: { type: Date, default: Date.now },
    status: {
      type: String,
      enum: ['queued', 'running', 'completed', 'failed'],
      default: 'completed',
    },
    baselineBranch: { type: String },
    candidateBranch: { type: String },
    detectedStack: { type: String },
    platform: { type: String },
    benchmarkMode: { type: String },
    gateMode: {
      type: String,
      enum: ['regression-guard', 'strict-speedup'],
      default: 'regression-guard',
    },
    testPath: { type: String, default: '/' },
    failureReason: { type: String },
    workflowRunUrl: { type: String },
    baselineMetrics: { type: MetricSetSchema },
    candidateMetrics: { type: MetricSetSchema },
    passed: { type: Boolean, default: false },
  },
  { _id: false }
);

const ABTestLogsSchema = new mongoose.Schema({
  githubUrl: { type: String, required: true },
  repoKey: { type: String, required: true, index: true },
  ownerEmail: { type: String, required: true, index: true },
  abTests: [ABTestRunSchema],
});

// Strict per-tenant uniqueness: two users testing the same repo never collide or leak runs
ABTestLogsSchema.index({ ownerEmail: 1, repoKey: 1 }, { unique: true });

const ABTestLogs = mongoose.models.ABTestLogs || mongoose.model('ABTestLogs', ABTestLogsSchema);

export default ABTestLogs;
