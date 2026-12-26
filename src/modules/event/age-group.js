import { AdminInputError } from "../admin/event-input.js";

export const AGE_CALC_RULES = new Set(["YEAR_DIFF", "EXACT_DATE"]);

function parseDateParts(value) {
  if (typeof value !== "string") return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1900 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  return { year, month, day };
}

export function calculateAge(birthday, referenceDate, rule = "YEAR_DIFF") {
  const birth = parseDateParts(birthday);
  const ref = parseDateParts(referenceDate);
  if (!birth || !ref) return null;
  let age = ref.year - birth.year;
  if (rule === "EXACT_DATE") {
    if (ref.month < birth.month || (ref.month === birth.month && ref.day < birth.day)) {
      age -= 1;
    }
  }
  return age < 0 ? null : age;
}

export function validateAgeGroups(ageGroups, validGenderIds) {
  if (!Array.isArray(ageGroups) || !ageGroups.length) return;
  const buckets = new Map();
  for (const group of ageGroups) {
    if (group.genderId !== null && !validGenderIds.has(String(group.genderId))) {
      throw new AdminInputError("เพศของรุ่นอายุไม่ถูกต้อง");
    }
    const min = group.minAge === null ? 0 : group.minAge;
    const max = group.maxAge === null ? Infinity : group.maxAge;
    if (min > max) {
      throw new AdminInputError(`ช่วงอายุของรุ่น "${group.name}" ไม่ถูกต้อง`);
    }
    const key = group.genderId === null ? "ALL" : String(group.genderId);
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push({ name: group.name, min, max });
  }
  for (const list of buckets.values()) {
    const sorted = [...list].sort((a, b) => a.min - b.min || a.max - b.max);
    for (let i = 1; i < sorted.length; i += 1) {
      const prev = sorted[i - 1];
      const curr = sorted[i];
      if (curr.min <= prev.max) {
        throw new AdminInputError(
          `ช่วงอายุของรุ่น "${prev.name}" และ "${curr.name}" ซ้อนทับกัน`,
        );
      }
    }
  }
}

export function matchAgeGroup(ageGroups, genderId, age) {
  if (!Array.isArray(ageGroups) || !ageGroups.length || age === null || !Number.isFinite(age)) {
    return null;
  }
  const targetGender = genderId == null ? null : String(genderId);
  const fits = (g) =>
    (g.minAge == null || age >= Number(g.minAge)) &&
    (g.maxAge == null || age <= Number(g.maxAge));

  if (targetGender !== null) {
    const genderMatch = ageGroups.find(
      (g) => g.genderId != null && String(g.genderId) === targetGender && fits(g),
    );
    if (genderMatch) return genderMatch;
  }
  return (
    ageGroups.find(
      (g) => (g.genderId == null || g.genderId === "") && fits(g),
    ) ?? null
  );
}
