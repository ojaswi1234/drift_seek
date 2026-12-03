import mongoose from 'mongoose';

const CentralRunnerAccessSchema = new mongoose.Schema(
  {
    requesterEmail: { type: String, required: true, lowercase: true, trim: true, index: true },
    requesterUsername: { type: String, trim: true, default: '' },
    requesterName: { type: String, trim: true, default: '' },
    requestedDurationHours: { type: Number, required: true, min: 1, max: 720 },
    approvedDurationHours: { type: Number, min: 1, max: 720 },
    reason: { type: String, required: true, trim: true, maxlength: 500 },
    targetRepoHint: { type: String, trim: true, maxlength: 200, default: '' },
    status: {
      type: String,
      enum: ['pending', 'approved', 'rejected', 'revoked'],
      default: 'pending',
      index: true,
    },
    reviewedByEmail: { type: String, trim: true, default: '' },
    reviewNote: { type: String, trim: true, maxlength: 300, default: '' },
    reviewedAt: { type: Date },
    approvedAt: { type: Date },
    expiresAt: { type: Date, index: true },
  },
  { timestamps: true }
);

CentralRunnerAccessSchema.index({ requesterEmail: 1, status: 1, expiresAt: -1 });
CentralRunnerAccessSchema.index({ status: 1, createdAt: -1 });

const CentralRunnerAccess =
  mongoose.models.CentralRunnerAccess ||
  mongoose.model('CentralRunnerAccess', CentralRunnerAccessSchema);

export default CentralRunnerAccess;
