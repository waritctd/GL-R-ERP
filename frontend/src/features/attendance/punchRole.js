/** Which of the day's scans a punch is. A single scan is deliberately left unlabelled — the day row already
 * says which side is missing, and calling a lone punch "เข้า" would assert a direction the data does not
 * carry. */
export function punchRole(index, total) {
  if (total === 1) return { label: '', muted: true };
  if (index === 0) return { label: 'เข้า', muted: false };
  if (index === total - 1) return { label: 'ออก', muted: false };
  return { label: 'ระหว่างวัน', muted: true };
}
