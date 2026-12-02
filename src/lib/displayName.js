export function validateDisplayName(input, currentName, lastUpdatedAt, now = Date.now()) {
  const name = input.trim();
  const length = Array.from(name).length;
  if (length < 2 || length > 24) throw new Error('Use 2–24 characters for your display name.');
  const nextEdit = Number(lastUpdatedAt) + 7 * 24 * 60 * 60 * 1000;
  if (name !== currentName && lastUpdatedAt && now < nextEdit) {
    throw new Error('You can change your name again on ' + new Date(nextEdit).toLocaleString() + '.');
  }
  return name;
}
