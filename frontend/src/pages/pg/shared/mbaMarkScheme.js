export function evaluateMbaPaper({ evaluationType, caMarks, eseMarks, moocStatus }) {
  if (evaluationType === 'MOOC_PASS_ONLY') {
    const status = String(moocStatus || 'PENDING').toUpperCase();
    return {
      isMooc: true,
      status,
      passed: status === 'PASSED',
      total: null,
      maxTotal: null,
      label: status === 'PASSED' ? 'PASSED' : status === 'FAILED' ? 'FAILED' : 'PENDING',
    };
  }

  const ca = Number(caMarks ?? 0);
  const ese = Number(eseMarks ?? 0);
  const total = ca + ese;

  if (evaluationType === 'PROJECT_VIVA') {
    const passed = total >= 50;
    return {
      isMooc: false,
      ca,
      ese,
      total,
      maxTotal: 100,
      passed,
      reason: passed ? 'OK' : '< 50 Total',
    };
  }

  // STANDARD_100 & INTERNSHIP_100 (CA 25 + ESE 75 = 100; Pass >= 50 and ESE >= 38)
  const eseOk = ese >= 38;
  const totalOk = total >= 50;
  const passed = eseOk && totalOk;
  return {
    isMooc: false,
    ca,
    ese,
    total,
    maxTotal: 100,
    passed,
    reason: !eseOk ? '< 38 ESE' : !totalOk ? '< 50 Total' : 'OK',
  };
}

export function canClearS4ProjectViva({ mooc1Status, mooc2Status, projectPassed }) {
  const m1 = String(mooc1Status || 'PENDING').toUpperCase() === 'PASSED';
  const m2 = String(mooc2Status || 'PENDING').toUpperCase() === 'PASSED';
  const moocCleared = m1 && m2;
  return {
    moocCleared,
    canClear: Boolean(projectPassed && moocCleared),
    lockReason: !moocCleared
      ? 'MOOC prerequisite pending/failed — Project & Viva clearance locked.'
      : null,
  };
}