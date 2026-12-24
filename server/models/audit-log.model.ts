import mongoose from 'mongoose';

const auditLogSchema = new mongoose.Schema(
    {
        accountId: { type: String, required: true, index: true },
        accountName: String,
        accountEmail: String,
        action: { type: String, required: true, index: true }, // create | update | delete | restore | permanent_delete | status | permissions
        resource: { type: String, required: true, index: true }, // songs | topics | singers | albums | accounts | users | roles | settings | comments | trash
        resourceId: String,
        details: String,
    },
    { timestamps: true }
);

auditLogSchema.index({ createdAt: -1 });

const AuditLog = mongoose.model('AuditLog', auditLogSchema, 'audit-logs');
export default AuditLog;
