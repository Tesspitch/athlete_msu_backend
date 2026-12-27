export async function nextBibNumber(tx, eventId) {
  await tx.execute(
    "SELECT evt_id FROM `Event` WHERE evt_id = ? FOR UPDATE",
    [eventId],
  );
  const rows = await tx.execute(
    `SELECT MAX(CAST(r.bib_number AS UNSIGNED)) AS maxBib
     FROM Event_Regis r
     JOIN Event_Item i ON i.evt_item_id = r.evt_item_id
     WHERE i.evt_id = ? AND r.bib_number REGEXP '^[0-9]+$'`,
    [eventId],
  );
  const next = Number(rows[0]?.maxBib || 0) + 1;
  return String(next).padStart(5, "0");
}
