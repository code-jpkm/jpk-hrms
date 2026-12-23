/**
 * The company name is read from the company record (Tenant.name) every time a
 * WhatsApp, email, PDF or AI text is made. A few places keep their own copy of
 * it as saved text: the payslip PDF heading (Payroll → Payslip design), the
 * letterhead of letter templates, the email sender name, and messages waiting
 * to be sent. These helpers keep that saved text in step with the record.
 */
const Tenant = require('../models/Tenant');
const PayslipTemplate = require('../models/PayslipTemplate');
const DocumentTemplate = require('../models/DocumentTemplate');
const IntegrationSetting = require('../models/IntegrationSetting');
const Notice = require('../models/Notice');
const JobOpening = require('../models/JobOpening');
const RecruitmentJobProfile = require('../models/RecruitmentJobProfile');
const InAppNotification = require('../models/InAppNotification');
const NotificationLog = require('../models/NotificationLog');

// The demo name the company record had from the first setup, as it can appear
// in saved text (also HTML-escaped, and with "and" / "Private Limited").
const DEMO_NAME_IN_TEXT = /Nexus\s+Foundry(?:\s*(?:&amp;|&|and)\s*Exports)?(?:\s+(?:Pvt\.?|Private)\s*(?:Ltd\.?|Limited))?/gi;

// Saved text that can carry the company name. Messages already sent stay as
// they were sent (the delivery log is the record of what went out); waiting or
// failed ones are corrected so a retry goes out with the right name.
const SAVED_TEXT = [
  { key: 'payslipFormats', model: PayslipTemplate, fields: ['companyName', 'companyAddress', 'headerText', 'footerText', 'customLines', 'earningsLabels', 'deductionLabels'] },
  { key: 'letterTemplates', model: DocumentTemplate, fields: ['name', 'description', 'watermarkText', 'blocks'] },
  { key: 'payslipFooter', model: Tenant, byId: true, fields: ['salarySlipFormat'] },
  { key: 'notices', model: Notice, fields: ['title', 'body'], lookIn: ['title', 'body'] },
  { key: 'jobOpenings', model: JobOpening, fields: ['title', 'description'], lookIn: ['title', 'description'] },
  { key: 'jobProfiles', model: RecruitmentJobProfile, fields: ['title', 'description'], lookIn: ['title', 'description'] },
  { key: 'appNotifications', model: InAppNotification, fields: ['title', 'body'], lookIn: ['title', 'body'] },
  {
    key: 'unsentMessages',
    model: NotificationLog,
    fields: ['subject', 'body', 'html', 'template'],
    lookIn: ['subject', 'body', 'html', 'template.params'],
    where: { status: { $in: ['QUEUED', 'FAILED', 'SKIPPED'] }, 'meta.sensitive': { $ne: true } }
  }
];

function isPlainObject(value) {
  if (!value || typeof value !== 'object') return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/** A copy of value with every string passed through fn; ids, dates and files are left alone. */
function mapStrings(value, fn) {
  if (typeof value === 'string') return fn(value);
  if (Array.isArray(value)) return value.map((item) => mapStrings(item, fn));
  if (isPlainObject(value)) return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, mapStrings(item, fn)]));
  return value;
}

function forgetCached(tenantId) {
  require('./messaging/dispatcher').forgetCompanyName(tenantId);
  require('./integrationConfigService').invalidate(tenantId);
}

/**
 * Replace text matching `pattern` (a global RegExp) with `name` in every saved
 * place listed above. Returns how many records changed in each place.
 * Saved dates are kept, so "latest template" choices do not change.
 */
async function replaceInSavedText(tenantId, pattern, name) {
  const lookFor = new RegExp(pattern.source, 'i');
  // "…at Nexus Foundry." must not become "…Pvt. Ltd.." (name ending in a full stop).
  const swap = (text) => {
    const out = text.replace(pattern, name);
    return out !== text && name.endsWith('.') ? out.split(`${name}.`).join(name) : out;
  };
  const changed = {};
  for (const place of SAVED_TEXT) {
    const query = place.byId ? { _id: tenantId } : { tenantId, ...(place.where || {}) };
    if (place.lookIn) query.$or = place.lookIn.map((path) => ({ [path]: lookFor }));
    const docs = await place.model.find(query).select(place.fields.join(' ')).lean();
    let count = 0;
    for (const doc of docs) {
      const set = {};
      for (const field of place.fields) {
        if (doc[field] === undefined || doc[field] === null) continue;
        const next = mapStrings(doc[field], swap);
        if (JSON.stringify(next) !== JSON.stringify(doc[field])) set[field] = next;
      }
      if (!Object.keys(set).length) continue;
      await place.model.updateOne({ _id: doc._id }, { $set: set }, { timestamps: false });
      count += 1;
    }
    if (count) changed[place.key] = count;
  }
  return changed;
}

/** One-time: the demo name, wherever it was saved as text, becomes the company name. */
async function correctDemoName(tenantId, name) {
  const changed = await replaceInSavedText(tenantId, DEMO_NAME_IN_TEXT, name);
  // The email sender name ("From" in the inbox), e.g. "Nexus HR".
  const setting = await IntegrationSetting.findOne({ tenantId }).select('email.fromName').lean();
  if (/nexus/i.test(setting?.email?.fromName || '')) {
    await IntegrationSetting.updateOne({ _id: setting._id }, { $set: { 'email.fromName': name } });
    changed.senderName = 1;
  }
  forgetCached(tenantId);
  return changed;
}

/**
 * After the company name changes in Company Settings: the payslip PDF heading,
 * letterheads and the email sender name that were exactly the old name take
 * the new one. A sentence that mentions the old name is left as HR wrote it.
 */
async function followRename(tenantId, oldName, newName) {
  const from = String(oldName || '').trim();
  const to = String(newName || '').trim();
  const changed = {};
  if (!from || !to || from === to) {
    forgetCached(tenantId);
    return changed;
  }
  const payslips = await PayslipTemplate.updateMany({ tenantId, companyName: from }, { $set: { companyName: to } }, { timestamps: false });
  if (payslips.modifiedCount) changed.payslipFormats = payslips.modifiedCount;

  const templates = await DocumentTemplate.find({ tenantId, 'blocks.text': from }).select('blocks').lean();
  for (const template of templates) {
    const blocks = template.blocks.map((block) => (String(block.text || '').trim() === from ? { ...block, text: to } : block));
    await DocumentTemplate.updateOne({ _id: template._id }, { $set: { blocks } }, { timestamps: false });
  }
  if (templates.length) changed.letterTemplates = templates.length;

  const sender = await IntegrationSetting.updateOne({ tenantId, 'email.fromName': from }, { $set: { 'email.fromName': to } });
  if (sender.modifiedCount) changed.senderName = 1;

  forgetCached(tenantId);
  return changed;
}

module.exports = { DEMO_NAME_IN_TEXT, replaceInSavedText, correctDemoName, followRename, mapStrings };
