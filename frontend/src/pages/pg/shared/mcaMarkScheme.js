/**
 * Client-side live preview evaluator matching PG MCA backend grading & pass rules.
 * Final persisted calculations always come from /api/pg/mca/ PostgreSQL endpoints.
 */

export function mapMcaPercentageToGrade(percentage) {
  if (percentage === null || percentage === undefined || Number.isNaN(Number(percentage))) {
    return { grade: '', gradePoint: null };
  }
  const pct = Number(percentage);
  if (pct >= 90 && pct <= 100) return { grade: 'O', gradePoint: 10.0 };
  if (pct >= 85) return { grade: 'A+', gradePoint: 9.0 };
  if (pct >= 80) return { grade: 'A', gradePoint: 8.5 };
  if (pct >= 70) return { grade: 'B+', gradePoint: 8.0 };
  if (pct >= 60) return { grade: 'B', gradePoint: 7.0 };
  if (pct >= 55) return { grade: 'C', gradePoint: 6.0 };
  if (pct >= 50) return { grade: 'D', gradePoint: 5.0 };
  return { grade: 'F', gradePoint: 0.0 };
}

export function evaluateMcaPaper({
  paperMode = 'STANDARD',
  caMarks = null,
  eseMarks = null,
  caMax = 50,
  eseMax = 100,
  caMinPct = null,
  eseMinPct = null,
  isAbsent = false,
  isIncomplete = false,
  skillResult = 'PENDING',
} = {}) {
  const effCaMax = Number(caMax ?? 50);
  const effEseMax = Number(eseMax ?? 100);
  const maxMarks = effCaMax + effEseMax;

  if (paperMode === 'SKILL_ENHANCEMENT') {
    if (isAbsent) {
      return {
        totalMarks: null,
        maxMarks: 0,
        percentage: null,
        grade: 'Ab',
        gradePoint: null,
        result: 'Ab',
        isPassed: false,
        reason: 'Absent',
      };
    }
    if (isIncomplete) {
      return {
        totalMarks: null,
        maxMarks: 0,
        percentage: null,
        grade: 'CI',
        gradePoint: null,
        result: 'CI',
        isPassed: false,
        reason: 'Incomplete (CI)',
      };
    }
    const sr = String(skillResult || 'PENDING').trim().toUpperCase();
    if (sr === 'P' || sr === 'PASS' || sr === 'PASSED') {
      return {
        totalMarks: null,
        maxMarks: 0,
        percentage: null,
        grade: 'P',
        gradePoint: null,
        result: 'P',
        isPassed: true,
        reason: 'Passed',
      };
    }
    if (sr === 'F' || sr === 'FAIL' || sr === 'FAILED') {
      return {
        totalMarks: null,
        maxMarks: 0,
        percentage: null,
        grade: 'F',
        gradePoint: null,
        result: 'F',
        isPassed: false,
        reason: 'Failed',
      };
    }
    return {
      totalMarks: null,
      maxMarks: 0,
      percentage: null,
      grade: '',
      gradePoint: null,
      result: 'PENDING',
      isPassed: false,
      reason: 'Pending',
    };
  }

  const hasCa = caMarks !== null && caMarks !== undefined && caMarks !== '' && !Number.isNaN(Number(caMarks));
  const hasEse = eseMarks !== null && eseMarks !== undefined && eseMarks !== '' && !Number.isNaN(Number(eseMarks));
  const caVal = hasCa ? Number(caMarks) : null;
  const eseVal = hasEse ? Number(eseMarks) : null;

  if (isAbsent) {
    return {
      totalMarks: caVal ?? 0,
      maxMarks,
      percentage: 0,
      grade: 'Ab',
      gradePoint: 0.0,
      result: 'Ab',
      isPassed: false,
      reason: 'Absent',
    };
  }
  if (isIncomplete) {
    return {
      totalMarks: hasCa || hasEse ? (caVal ?? 0) + (eseVal ?? 0) : null,
      maxMarks,
      percentage: null,
      grade: 'CI',
      gradePoint: 0.0,
      result: 'CI',
      isPassed: false,
      reason: 'Incomplete (CI)',
    };
  }
  if (!hasCa && !hasEse) {
    return {
      totalMarks: null,
      maxMarks,
      percentage: null,
      grade: '',
      gradePoint: null,
      result: 'PENDING',
      isPassed: false,
      reason: 'Pending',
    };
  }
  if (effEseMax > 0 && !hasEse) {
    return {
      totalMarks: caVal ?? 0,
      maxMarks,
      percentage: null,
      grade: '',
      gradePoint: null,
      result: 'PENDING',
      isPassed: false,
      reason: 'Awaiting ESA',
    };
  }

  const totalMarks = (caVal ?? 0) + (eseVal ?? 0);
  if (maxMarks <= 0) {
    return {
      totalMarks,
      maxMarks,
      percentage: null,
      grade: 'F',
      gradePoint: 0.0,
      result: 'F',
      isPassed: false,
      reason: 'Invalid Max',
    };
  }

  const pct = Math.min(100, Number(((totalMarks / maxMarks) * 100).toFixed(2)));
  let passed = pct >= 50;
  let reason = passed ? 'Passed' : '< 50% Total';

  if (paperMode === 'DISSERTATION') {
    const effCaMin = Number(caMinPct ?? 50);
    const effEseMin = Number(eseMinPct ?? 50);
    const caPct = effCaMax > 0 ? ((caVal ?? 0) / effCaMax) * 100 : 100;
    const esePct = effEseMax > 0 ? ((eseVal ?? 0) / effEseMax) * 100 : 100;
    if (caPct < effCaMin) {
      passed = false;
      reason = '< 50% CA';
    } else if (esePct < effEseMin) {
      passed = false;
      reason = '< 50% ESA';
    }
  } else if (paperMode === 'STANDARD') {
    if (caMinPct !== null && caMinPct !== undefined && effCaMax > 0) {
      const caPct = ((caVal ?? 0) / effCaMax) * 100;
      if (caPct < Number(caMinPct)) {
        passed = false;
        reason = `< ${caMinPct}% CA`;
      }
    }
    if (eseMinPct !== null && eseMinPct !== undefined && effEseMax > 0) {
      const esePct = ((eseVal ?? 0) / effEseMax) * 100;
      if (esePct < Number(eseMinPct)) {
        passed = false;
        reason = `< ${eseMinPct}% ESA`;
      }
    }
  }

  if (!passed) {
    return {
      totalMarks,
      maxMarks,
      percentage: pct,
      grade: 'F',
      gradePoint: 0.0,
      result: 'F',
      isPassed: false,
      reason,
    };
  }

  const { grade, gradePoint } = mapMcaPercentageToGrade(pct);
  return {
    totalMarks,
    maxMarks,
    percentage: pct,
    grade,
    gradePoint,
    result: 'P',
    isPassed: true,
    reason: 'Passed',
  };
}
