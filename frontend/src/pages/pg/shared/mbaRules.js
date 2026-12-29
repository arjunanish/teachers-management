export const isCommonFlowSemester = (semester) => {
  const n = Number(semester);
  return n === 1 || n === 2;
};

export const getEligibleMinorSubjects = (tracks = [], majorTrack = null) => {
  if (!majorTrack) return [];
  const majorId = String(majorTrack.id ?? majorTrack.code);
  const disallowSelf = majorTrack.disallow_self_minor !== false;

  const seen = new Set();
  const result = [];

  tracks.forEach((track) => {
    const trackId = String(track.id ?? track.code);
    if (disallowSelf && trackId === majorId) return;

    const pool = Array.isArray(track.minor_pool_subjects) ? track.minor_pool_subjects : [];
    pool.forEach((subj) => {
      const sId = String(subj.id);
      if (seen.has(sId)) return;
      seen.add(sId);
      result.push({
        ...subj,
        source_track_id: track.id ?? track.code,
        source_track_code: track.code,
        source_track_name: track.name,
      });
    });
  });

  return result;
};

export const validateMbaSelection = ({
  isCommonFlow = false,
  majorTrack = null,
  selectedMinorIds = [],
  eligibleMinorSubjects = [],
}) => {
  if (isCommonFlow) {
    return {
      valid: false,
      code: 'COMMON_FLOW_SCHEME',
      message: 'Semesters 1 & 2 follow a common flow; specialization selection is not required.',
    };
  }
  if (!majorTrack) {
    return {
      valid: false,
      code: 'MAJOR_REQUIRED',
      message: 'Please select a Major specialization track.',
    };
  }

  const requiredMinor = Number(majorTrack.minor_required_count ?? 0);
  const selectedSet = new Set(selectedMinorIds.map(String));
  const eligibleIdSet = new Set(eligibleMinorSubjects.map((s) => String(s.id)));
  const selfMinorIds = new Set(
    (majorTrack.minor_pool_subjects || []).map((s) => String(s.id))
  );

  if (majorTrack.disallow_self_minor !== false) {
    for (const id of selectedSet) {
      if (selfMinorIds.has(id)) {
        return {
          valid: false,
          code: 'SELF_MINOR_NOT_ALLOWED',
          message: `You cannot pick minor papers from your own Major track (${majorTrack.name}).`,
        };
      }
    }
  }

  for (const id of selectedSet) {
    if (!eligibleIdSet.has(id)) {
      return {
        valid: false,
        code: 'OUT_OF_POOL_SUBJECT',
        message: 'One or more selected minor subjects are not in an eligible minor pool.',
      };
    }
  }

  if (selectedSet.size !== requiredMinor) {
    return {
      valid: false,
      code: 'INVALID_MINOR_COUNT',
      message: `Select exactly ${requiredMinor} minor paper${requiredMinor === 1 ? '' : 's'} for ${majorTrack.name} Major.`,
    };
  }

  return { valid: true, code: null, message: '' };
};

export const calculateExpectedTotalPapers = (coreCount = 0, majorTrack = null) => {
  if (!majorTrack) return Number(coreCount) || 0;
  return (
    (Number(coreCount) || 0) +
    (Number(majorTrack.major_required_count) || 0) +
    (Number(majorTrack.minor_required_count) || 0)
  );
};