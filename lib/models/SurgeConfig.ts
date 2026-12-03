import mongoose from 'mongoose';

const ReadinessChecksSchema = new mongoose.Schema(
  {
    cdn: { type: Boolean, default: true },
    compression: { type: Boolean, default: true },
    protocol: { type: Boolean, default: true },
    cacheHeaders: { type: Boolean, default: true },
    sslExpiry: { type: Boolean, default: true },
  },
  { _id: false }
);

const SurgeConfigSchema = new mongoose.Schema(
  {
    monitorId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'WebServer',
      required: true,
      unique: true,
    },
    ownerEmail: { type: String, required: true, index: true },

    // Core monitoring & real-world SRE threshold settings
    checkIntervalMinutes: { type: Number, default: 5, min: 1, max: 60 },
    useBlackboxProbe: { type: Boolean, default: true },
    telegramEnabled: { type: Boolean, default: true },
    telegramChatId: { type: String, default: '' },
    alertOnHighLatency: { type: Boolean, default: true },
    latencyThresholdMs: { type: Number, default: 1500, min: 100, max: 30000 },
    alertOnSslExpiry: { type: Boolean, default: true },
    sslExpiryAlertDays: { type: Number, default: 14, min: 1, max: 90 },

    readinessChecks: { type: ReadinessChecksSchema, default: () => ({}) },
    lastReadinessReport: {
      score: Number,
      report: mongoose.Schema.Types.Mixed,
      generatedAt: Date,
    },

    // Legacy fields preserved as optional for seamless compatibility with older DB docs
    baselineInterval: { type: Number, default: 5, min: 1, max: 60 },
    events: { type: [mongoose.Schema.Types.Mixed], default: [] },
    actionOnlyOnScheduledDays: { type: Boolean, default: false },
    activeDaysOfWeek: { type: [Number], default: [] },
  },
  {
    timestamps: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  }
);

const SurgeConfig = mongoose.models.SurgeConfig || mongoose.model('SurgeConfig', SurgeConfigSchema);

export default SurgeConfig;
