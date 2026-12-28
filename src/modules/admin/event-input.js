const statuses = new Set(["DRAFT", "PUBLISHED", "CANCELLED", "COMPLETED"]);
const ageCalcRules = new Set(["YEAR_DIFF", "EXACT_DATE"]);
export const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const integerId = /^[1-9]\d{0,9}$/;
export const mediaKeyPattern =
  /^event-details\/[a-f0-9-]{36}\.(?:jpg|png|webp)$/;

export class AdminInputError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

function text(value, limit, field) {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.trim().length > limit
  ) {
    throw new AdminInputError(`กรอก${field}ไม่เกิน ${limit} ตัวอักษร`);
  }
  return value.trim();
}

function dateTime(value, field, optional = false) {
  if (optional && !value) return null;
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)
  ) {
    throw new AdminInputError(`กรอก${field}`);
  }
  const local = new Date(value + "Z");
  if (
    !Number.isFinite(local.getTime()) ||
    local.toISOString().slice(0, 16) !== value ||
    Number(value.slice(0, 4)) < 1000
  ) {
    throw new AdminInputError(`${field}ไม่ถูกต้อง`);
  }
  return new Date(value + "+07:00")
    .toISOString()
    .slice(0, 19)
    .replace("T", " ");
}

function childId(value) {
  if (
    typeof value !== "string" ||
    (!integerId.test(value) && !uuidPattern.test(value))
  ) {
    throw new AdminInputError("รหัสระยะหรือของที่ระลึกไม่ถูกต้อง");
  }
  return value;
}

function entries(value, limit) {
  if (!Array.isArray(value) || value.length > limit)
    throw new AdminInputError(
      "รายการย่อยมีรูปแบบไม่ถูกต้องหรือมีจำนวนมากเกินไป",
    );
  return value;
}

function requireDistinct(items) {
  if (new Set(items.map(({ id }) => id)).size !== items.length) {
    throw new AdminInputError("พบรหัสรายการย่อยซ้ำ");
  }
  return items;
}

function contentMedia(description) {
  if (description?.type !== "doc" || !Array.isArray(description.content)) {
    throw new AdminInputError("รายละเอียดกิจกรรมต้องเป็น Tiptap JSON");
  }
  const keys = new Set();
  const nodes = [description];
  while (nodes.length) {
    const node = nodes.pop();
    if (!node || typeof node !== "object" || typeof node.type !== "string") {
      throw new AdminInputError("โครงสร้าง Tiptap JSON ไม่ถูกต้อง");
    }
    if (node.type === "image") {
      const key = node.attrs?.mediaKey;
      if (typeof key !== "string" || !mediaKeyPattern.test(key)) {
        throw new AdminInputError(
          "รูปในรายละเอียดต้องมาจากการอัปโหลดผ่านตัวแก้ไข",
        );
      }
      node.attrs.src = "/api/admin/preview-media/" + key;
      keys.add(key);
    }
    if (node.content !== undefined) nodes.push(...entries(node.content, 2000));
  }
  return [...keys];
}

export function normalizeEvent(input) {
  if (!input || !statuses.has(input.status))
    throw new AdminInputError("สถานะกิจกรรมไม่ถูกต้อง");
  const startsAt = dateTime(input.startsAt, "วันเริ่มงาน");
  const endsAt = dateTime(input.endsAt, "วันสิ้นสุดงาน");
  const registrationStartsAt = dateTime(
    input.registrationStartsAt,
    "วันเปิดสมัคร",
  );
  const registrationEndsAt = dateTime(
    input.registrationEndsAt,
    "วันปิดสมัคร",
    true,
  );
  if (
    endsAt < startsAt ||
    (registrationEndsAt && registrationEndsAt < registrationStartsAt)
  ) {
    throw new AdminInputError(
      "วันและเวลาสิ้นสุดต้องไม่อยู่ก่อนวันและเวลาเริ่ม",
    );
  }
  if (registrationEndsAt && registrationEndsAt > endsAt) {
    throw new AdminInputError(
      "วันปิดรับสมัครต้องไม่อยู่หลังวันสิ้นสุดงาน",
    );
  }
  if (registrationStartsAt > endsAt) {
    throw new AdminInputError(
      "วันเปิดรับสมัครต้องไม่อยู่หลังวันสิ้นสุดงาน",
    );
  }
  const lat = typeof input.lat === "string" ? input.lat.trim() : "";
  const long = typeof input.long === "string" ? input.long.trim() : "";
  const coordinate = /^-?\d{1,3}(?:\.\d{1,7})?$/;
  if (
    Boolean(lat) !== Boolean(long) ||
    (lat &&
      (!coordinate.test(lat) ||
        !coordinate.test(long) ||
        Math.abs(Number(lat)) > 90 ||
        Math.abs(Number(long)) > 180))
  )
    throw new AdminInputError(
      "พิกัดไม่ถูกต้อง กรุณากรอกละติจูดและลองจิจูดคู่กัน",
    );

  const ageCalcRule =
    input.ageCalcRule == null || input.ageCalcRule === ""
      ? "YEAR_DIFF"
      : String(input.ageCalcRule);
  if (!ageCalcRules.has(ageCalcRule)) {
    throw new AdminInputError("กติกาการคำนวณอายุไม่ถูกต้อง");
  }

  const parseAgeBound = (value, field) => {
    if (value === null || value === undefined || value === "") return null;
    const raw = String(value).trim();
    if (!/^\d{1,3}$/.test(raw)) {
      throw new AdminInputError(`${field}ต้องเป็นจำนวนเต็ม 0–150`);
    }
    const num = Number(raw);
    if (num < 0 || num > 150) {
      throw new AdminInputError(`${field}ต้องอยู่ระหว่าง 0–150`);
    }
    return num;
  };

  const distances = requireDistinct(
    entries(input.distances, 50).map((item) => {
      if (
        !item ||
        typeof item.price !== "string" ||
        !/^\d{1,8}(?:\.\d{1,2})?$/.test(item.price)
      ) {
        throw new AdminInputError(
          "ระบุค่าสมัครเป็นบาท ทศนิยมไม่เกิน 2 ตำแหน่ง",
        );
      }
      if (
        typeof item.capacity !== "string" ||
        (item.capacity !== "" &&
          (!/^\d+$/.test(item.capacity) || Number(item.capacity) < 1 || Number(item.capacity) > 2147483647))
      ) {
        throw new AdminInputError("โควตาต้องเป็นจำนวนเต็มตั้งแต่ 1 ขึ้นไป หรือเว้นว่างหากไม่จำกัด");
      }
      const ageGroups = requireDistinct(
        entries(item.ageGroups ?? [], 50).map((group, index) => {
          const genderRaw =
            group?.genderId === null || group?.genderId === undefined || group?.genderId === ""
              ? null
              : String(group.genderId);
          if (genderRaw !== null && !integerId.test(genderRaw)) {
            throw new AdminInputError("เพศของรุ่นอายุไม่ถูกต้อง");
          }
          const minAge = parseAgeBound(group?.minAge, "อายุต่ำสุด");
          const maxAge = parseAgeBound(group?.maxAge, "อายุสูงสุด");
          if (minAge !== null && maxAge !== null && minAge > maxAge) {
            throw new AdminInputError("อายุต่ำสุดต้องไม่มากกว่าอายุสูงสุด");
          }
          return {
            id: childId(group?.id),
            name: text(group?.name, 100, "ชื่อรุ่นอายุ"),
            genderId: genderRaw,
            minAge,
            maxAge,
            sortOrder: index,
          };
        }),
      );
      return {
        id: childId(item.id),
        name: text(item.name, 50, "ชื่อระยะ"),
        price: item.price,
        capacity: item.capacity === "" ? null : Number(item.capacity),
        ageGroups,
        accessories: requireDistinct(
          entries(item.accessories, 50).map((accessory) => {
            const type = String(accessory?.type ?? "");
            if (!integerId.test(type))
              throw new AdminInputError("เลือกประเภทของที่ระลึกจากข้อมูลหลัก");
            const sizes = [
              ...new Set(
                entries(accessory.sizes ?? [], 50).map((size) =>
                  text(size, 20, "ชื่อไซส์"),
                ),
              ),
            ];
            return {
              id: childId(accessory.id),
              name: text(accessory.name, 150, "ชื่อของที่ระลึก"),
              type,
              sizes,
            };
          }),
        ),
      };
    }),
  );
  if (input.status === "PUBLISHED" && !distances.length)
    throw new AdminInputError("เพิ่มอย่างน้อยหนึ่งระยะก่อนเผยแพร่");

  const mediaKeys = new Set(contentMedia(input.description));
  let coverImage = null;
  if (input.coverImage && typeof input.coverImage === "object") {
    const key = input.coverImage.mediaKey;
    const src = input.coverImage.src;
    if (
      typeof key !== "string" ||
      !mediaKeyPattern.test(key) ||
      typeof src !== "string" ||
      !src.includes("/api/admin/preview-media/")
    ) {
      throw new AdminInputError("รูปปกกิจกรรมต้องมาจากการอัปโหลดผ่านระบบ");
    }
    coverImage = { mediaKey: key, src: `/api/admin/preview-media/${key}` };
    mediaKeys.add(key);
  }

  const promptpayRecipientId =
    input.promptpayRecipientId != null && input.promptpayRecipientId !== ""
      ? Number(input.promptpayRecipientId)
      : null;
  if (
    promptpayRecipientId !== null &&
    (!Number.isInteger(promptpayRecipientId) || promptpayRecipientId < 1)
  ) {
    throw new AdminInputError("บัญชีรับเงินพร้อมเพย์ไม่ถูกต้อง");
  }
  const hasPaidDistance = distances.some((d) => Number(d.price) > 0);
  if (input.status === "PUBLISHED" && hasPaidDistance && promptpayRecipientId === null) {
    throw new AdminInputError(
      "กิจกรรมที่มีระยะค่าสมัครมากกว่า 0 บาท ต้องเลือกบัญชีพร้อมเพย์ที่เปิดใช้งานก่อนเผยแพร่",
    );
  }

  return {
    title: text(input.title, 255, "ชื่อกิจกรรม"),
    location: text(input.location, 255, "สถานที่"),
    status: input.status,
    lat: lat || null,
    long: long || null,
    startsAt,
    endsAt,
    registrationStartsAt,
    registrationEndsAt,
    coverImage,
    promptpayRecipientId,
    ageCalcRule,
    description: input.description,
    mediaKeys: [...mediaKeys],
    distances,
    revision: input.revision,
  };
}
