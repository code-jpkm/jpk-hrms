/**
 * One-time data updates, run when the server starts (after the database
 * connects). Each update is recorded in RuleAudit under its own action name and
 * runs once per company: later changes made on the Payroll page stay as HR set
 * them.
 */
const Tenant = require('../models/Tenant');
const PayrollRule = require('../models/PayrollRule');
const RuleAudit = require('../models/RuleAudit');
const { factoryFingerprintOnlyOn, switchOffFactoryPhoneAttendance } = require('./attendanceModeService');

// JPK statutory rules from November 2026, the same as in greytHR:
//   PF   12% of the earned Basic, on the full Basic (no ₹15,000 limit)
//   ESI  0.75% of the earned Basic; no ESI when the monthly Basic is above ₹21,000
//   P.Tax on the month's gross: up to 20,000 → 0 · up to 30,000 → 100 ·
//        up to 50,000 → 140 · up to 1,00,000 → 170 · above → 208
const JPK_PTAX_SLABS = [
  { from: 0, to: 20000, amount: 0 },
  { from: 20001, to: 30000, amount: 100 },
  { from: 30001, to: 50000, amount: 140 },
  { from: 50001, to: 100000, amount: 170 }
];
const JPK_PTAX_ABOVE_LAST_SLAB = 208;

async function applyJpkStatutoryRules(tenantId) {
  let rule = await PayrollRule.findOne({ tenantId, active: true });
  const before = rule ? rule.toObject() : null;
  if (!rule) rule = new PayrollRule({ tenantId, active: true, name: 'Default Payroll Rule' });
  rule.set('pf.applyWageCap', false);
  rule.set('esi.enabled', true);
  rule.set('esi.calculationBase', 'BASIC');
  rule.set('esi.grossCap', 21000);
  rule.set('ptax.enabled', true);
  rule.set('ptax.slabs', JPK_PTAX_SLABS);
  rule.set('ptax.defaultAmount', JPK_PTAX_ABOVE_LAST_SLAB);
  await rule.save();
  return { before, after: rule.toObject() };
}

// Factory staff mark attendance on the fingerprint machine only (the new company
// setting, on by default): any phone check-in, geofencing, anywhere or WFH switch
// left on for a factory employee is turned off once.
async function applyFactoryFingerprintOnly(tenantId) {
  const tenant = await Tenant.findById(tenantId).select('attendance').lean();
  if (!factoryFingerprintOnlyOn(tenant)) return { before: null, after: { skipped: 'Factory fingerprint-only is turned off for this company' } };
  const switchedOff = await switchOffFactoryPhoneAttendance(tenantId);
  return { before: { employees: switchedOff }, after: { switchedOff: switchedOff.length } };
}

// The company pays no Attendance Bonus (user, 27 Nov 2026). The payroll rule
// seeded in July added one to every payslip as a custom earning. It is taken out
// of the rule once; draft payslips that still carry it are made again in the
// background (HR's other edits stay). Released months are left as they are.
const ATTENDANCE_BONUS = /attendance\s*bonus/i;

async function rebuildDraftsWithoutAttendanceBonus(tenantId) {
  const PayrollRun = require('../models/PayrollRun');
  const SalarySlip = require('../models/SalarySlip');
  const { refreshPayrollAfterAttendanceChange } = require('./payrollSlipService');
  const runs = await PayrollRun.find({ tenantId, status: { $ne: 'FINALIZED' } }).select('_id month').lean();
  const rebuilt = [];
  for (const run of runs) {
    const slips = await SalarySlip.find({ tenantId, payrollRunId: run._id }).select('employeeId calculated.earnings.custom earnings.custom edits').lean();
    const carrying = slips.filter((slip) => [
      ...Object.keys(slip.calculated?.earnings?.custom || {}),
      ...Object.keys(slip.earnings?.custom || {}),
      ...Object.keys(slip.edits?.lines || {})
    ].some((key) => ATTENDANCE_BONUS.test(key)));
    if (!carrying.length) continue;
    for (const slip of carrying) {
      const pinned = Object.keys(slip.edits?.lines || {}).filter((key) => ATTENDANCE_BONUS.test(key));
      if (pinned.length) await SalarySlip.updateOne({ _id: slip._id }, { $unset: Object.fromEntries(pinned.map((key) => [`edits.lines.${key}`, 1])) });
    }
    await refreshPayrollAfterAttendanceChange({ tenantId, employeeIds: carrying.map((slip) => slip.employeeId), months: [run.month] });
    rebuilt.push({ month: run.month, slips: carrying.length });
  }
  return rebuilt;
}

async function removeAttendanceBonus(tenantId) {
  const rules = await PayrollRule.find({ tenantId });
  const removed = [];
  for (const rule of rules) {
    const bonus = (rule.customEarnings || []).filter((item) => ATTENDANCE_BONUS.test(item.name || ''));
    if (!bonus.length) continue;
    removed.push({ ruleId: String(rule._id), rule: rule.name, items: bonus.map((item) => item.toObject ? item.toObject() : item) });
    rule.customEarnings = (rule.customEarnings || []).filter((item) => !ATTENDANCE_BONUS.test(item.name || ''));
    await rule.save();
  }
  // Remaking the draft payslips can take a while on a far-away database, so it
  // runs after the server is up.
  const later = setTimeout(() => {
    rebuildDraftsWithoutAttendanceBonus(tenantId)
      .then((rebuilt) => { if (rebuilt.length) console.log(`[startup] Attendance Bonus taken off draft payslips: ${rebuilt.map((r) => `${r.month} (${r.slips})`).join(', ')}`); })
      .catch((error) => console.error('[startup] could not remake draft payslips without the Attendance Bonus:', error.message));
  }, 3000);
  if (later.unref) later.unref();
  return { before: { removed }, after: { rulesChanged: removed.length, draftPayslips: 'remade in the background' } };
}

// The company record still had the demo name "Nexus Foundry & Exports Pvt Ltd"
// from the first setup; every WhatsApp / email (wishes, payslips, logins) and
// the AI wording used it (user, 15 Dec 2026). Corrected once; later changes are
// made in Company Settings → Company name.
const JPK_COMPANY_NAME = 'JPK Metallics Pvt. Ltd.';
const DEMO_COMPANY_NAME = /nexus\s+foundry/i;

async function correctCompanyName(tenantId) {
  const tenant = await Tenant.findById(tenantId).select('name').lean();
  if (!tenant || !DEMO_COMPANY_NAME.test(tenant.name || '')) return { before: { name: tenant?.name }, after: { skipped: 'The company name is not the demo name' } };
  await Tenant.updateOne({ _id: tenantId }, { $set: { name: JPK_COMPANY_NAME } });
  require('./messaging/dispatcher').forgetCompanyName(tenantId);
  return { before: { name: tenant.name }, after: { name: JPK_COMPANY_NAME } };
}

// Places that kept their own copy of the demo name as text: the payslip PDF
// heading, letter templates, the email sender name, notices, job texts, app
// notifications and messages not sent yet. Messages already sent stay as sent.
async function correctCompanyNameInSavedText(tenantId) {
  const tenant = await Tenant.findById(tenantId).select('name').lean();
  const name = tenant?.name && !DEMO_COMPANY_NAME.test(tenant.name) ? tenant.name : JPK_COMPANY_NAME;
  const changed = await require('./companyNameService').correctDemoName(tenantId, name);
  return { before: { text: 'Nexus Foundry & Exports Pvt Ltd' }, after: { name, changed } };
}

const UPDATES = [
  {
    action: 'STARTUP_2026_11_STATUTORY_AS_GREYTHR',
    module: 'PAYROLL',
    reason: 'Statutory rules as in greytHR: PF on the full Basic, ESI on Basic (none above ₹21,000 Basic), new professional tax slabs',
    apply: applyJpkStatutoryRules
  },
  {
    action: 'STARTUP_2026_11_FACTORY_FINGERPRINT_ONLY',
    module: 'ATTENDANCE',
    reason: 'Factory staff use the fingerprint machine only: phone check-in, geofencing, anywhere attendance and work from home switched off for factory employees',
    apply: applyFactoryFingerprintOnly
  },
  {
    action: 'STARTUP_2026_11_REMOVE_ATTENDANCE_BONUS',
    module: 'PAYROLL',
    reason: 'The company pays no Attendance Bonus: removed from the payroll rule; draft payslips remade without it',
    apply: removeAttendanceBonus
  },
  {
    action: 'STARTUP_2026_12_COMPANY_NAME_JPK',
    module: 'COMPANY_SETTINGS',
    reason: 'Company name corrected from the demo name to JPK Metallics Pvt. Ltd. (used in every WhatsApp and email message)',
    apply: correctCompanyName
  },
  {
    action: 'STARTUP_2026_12_COMPANY_NAME_IN_SAVED_TEXT',
    module: 'COMPANY_SETTINGS',
    reason: 'Demo company name replaced where it was saved as text: payslip PDF heading, letter templates, email sender name, notices, job texts, app notifications and messages not sent yet',
    apply: correctCompanyNameInSavedText
  }
];

async function runStartupUpdates() {
  const tenants = await Tenant.find({ status: 'ACTIVE' }).select('_id').lean();
  for (const update of UPDATES) {
    for (const tenant of tenants) {
      try {
        const done = await RuleAudit.exists({ tenantId: tenant._id, module: update.module, action: update.action });
        if (done) continue;
        const { before, after } = await update.apply(tenant._id);
        await RuleAudit.create({ tenantId: tenant._id, module: update.module, action: update.action, before, after, reason: update.reason, source: 'SYSTEM' });
        console.log(`[startup] ${update.action} applied for company ${tenant._id}`);
      } catch (error) {
        console.error(`[startup] ${update.action} failed for company ${tenant._id}:`, error.message);
      }
    }
  }
}

module.exports = { runStartupUpdates, rebuildDraftsWithoutAttendanceBonus, correctCompanyName, correctCompanyNameInSavedText, JPK_COMPANY_NAME, JPK_PTAX_SLABS, JPK_PTAX_ABOVE_LAST_SLAB };
