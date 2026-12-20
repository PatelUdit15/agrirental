/**
 * Deterministic Equipment Specification Compatibility Engine (Phase C3).
 *
 * Evaluates tractor <-> attachment compatibility using real configured specs
 * (type pair, horsepower range, PTO speed, hitch type, hydraulic flow).
 *
 * Returns explicit statuses:
 *   - COMPATIBLE
 *   - INCOMPATIBLE
 *   - SPECIFICATION_VERIFICATION_REQUIRED (when required specs are missing — never guessed!)
 */
export function evaluateEquipmentCompatibility({ primary, attachment, compatRule = null, requireTypeRule = true }) {
  if (!primary || !attachment) {
    return {
      status: 'INCOMPATIBLE',
      compatible: false,
      needsVerification: false,
      reasons: ['Both primary machine and attachment are required for compatibility evaluation.'],
      checks: {},
    };
  }

  const reasons = [];
  const missingSpecs = [];
  const checks = {};

  // 1. Category / Type-pair check
  if (requireTypeRule && !compatRule) {
    return {
      status: 'INCOMPATIBLE',
      compatible: false,
      needsVerification: false,
      reasons: [
        `Type pair not approved: ${primary.type_code || primary.equipmentCode} cannot be paired with ${attachment.type_code || attachment.equipmentCode}.`,
      ],
      checks: { typePair: 'FAIL' },
    };
  }
  checks.typePair = 'PASS';

  // Helper to read snake_case or camelCase fields safely
  const num = (obj, ...keys) => {
    for (const k of keys) {
      if (obj?.[k] !== null && obj?.[k] !== undefined && obj?.[k] !== '') {
        const n = Number(obj[k]);
        if (Number.isFinite(n)) return n;
      }
    }
    return null;
  };
  const str = (obj, ...keys) => {
    for (const k of keys) {
      const v = obj?.[k];
      if (v !== null && v !== undefined && String(v).trim() !== '') return String(v).trim().toUpperCase();
    }
    return null;
  };

  // 2. Horsepower check
  const ratedHp = num(primary, 'rated_hp', 'ratedHp');
  const minHp = num(attachment, 'min_required_hp', 'minRequiredHp') ?? num(compatRule, 'min_horsepower', 'minHorsepower');
  const maxHp = num(attachment, 'max_permitted_hp', 'maxPermittedHp');

  if (minHp !== null || maxHp !== null) {
    if (ratedHp === null) {
      missingSpecs.push(`${primary.equipmentCode || 'Tractor'} rated horsepower is missing.`);
      checks.horsepower = 'MISSING_SPEC';
    } else if (minHp !== null && ratedHp < minHp) {
      reasons.push(`Tractor provides ${ratedHp} HP; attachment requires at least ${minHp} HP.`);
      checks.horsepower = 'FAIL';
    } else if (maxHp !== null && ratedHp > maxHp) {
      reasons.push(`Tractor provides ${ratedHp} HP; attachment permits maximum ${maxHp} HP.`);
      checks.horsepower = 'FAIL';
    } else {
      checks.horsepower = 'PASS';
    }
  } else {
    checks.horsepower = 'NOT_CONFIGURED';
  }

  // 3. PTO RPM check
  const tractorPto = num(primary, 'pto_rpm', 'ptoRpm');
  const reqPto = num(attachment, 'required_pto_rpm', 'requiredPtoRpm') ?? num(compatRule, 'required_pto_rpm', 'requiredPtoRpm');

  if (reqPto !== null) {
    if (tractorPto === null) {
      missingSpecs.push(`${primary.equipmentCode || 'Tractor'} PTO speed (RPM) is missing.`);
      checks.pto = 'MISSING_SPEC';
    } else if (tractorPto !== reqPto) {
      reasons.push(`PTO speed mismatch: tractor is ${tractorPto} RPM, attachment requires ${reqPto} RPM.`);
      checks.pto = 'FAIL';
    } else {
      checks.pto = 'PASS';
    }
  } else {
    checks.pto = 'NOT_CONFIGURED';
  }

  // 4. Hitch type check
  const tractorHitch = str(primary, 'hitch_type', 'hitchType');
  const reqHitch = str(attachment, 'required_hitch_type', 'requiredHitchType') ?? str(compatRule, 'required_hitch_type', 'requiredHitchType');

  if (reqHitch !== null) {
    if (tractorHitch === null) {
      missingSpecs.push(`${primary.equipmentCode || 'Tractor'} hitch type is missing.`);
      checks.hitch = 'MISSING_SPEC';
    } else if (tractorHitch !== reqHitch) {
      reasons.push(`Hitch type unsupported: tractor has ${tractorHitch}, attachment requires ${reqHitch}.`);
      checks.hitch = 'FAIL';
    } else {
      checks.hitch = 'PASS';
    }
  } else {
    checks.hitch = 'NOT_CONFIGURED';
  }

  // 5. Hydraulic flow check (L/min)
  const tractorHydro = num(primary, 'hydraulic_flow_lpm', 'hydraulicFlowLpm');
  const reqHydro = num(attachment, 'required_hydraulic_flow_lpm', 'requiredHydraulicFlowLpm');

  if (reqHydro !== null) {
    if (tractorHydro === null) {
      missingSpecs.push(`${primary.equipmentCode || 'Tractor'} hydraulic flow (L/min) is missing.`);
      checks.hydraulic = 'MISSING_SPEC';
    } else if (tractorHydro < reqHydro) {
      reasons.push(`Hydraulic flow insufficient: tractor provides ${tractorHydro} L/min, attachment requires ${reqHydro} L/min.`);
      checks.hydraulic = 'FAIL';
    } else {
      checks.hydraulic = 'PASS';
    }
  } else {
    checks.hydraulic = 'NOT_CONFIGURED';
  }

  if (reasons.length > 0) {
    return {
      status: 'INCOMPATIBLE',
      compatible: false,
      needsVerification: false,
      reasons,
      missingSpecs,
      checks,
    };
  }

  if (missingSpecs.length > 0) {
    return {
      status: 'SPECIFICATION_VERIFICATION_REQUIRED',
      compatible: false,
      needsVerification: true,
      reasons: missingSpecs,
      missingSpecs,
      checks,
    };
  }

  return {
    status: 'COMPATIBLE',
    compatible: true,
    needsVerification: false,
    reasons: [],
    missingSpecs: [],
    checks,
  };
}
