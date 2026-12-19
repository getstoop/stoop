// The name an admin is offered when freeing a deleted account's username:
// "deleted_" and the start of the account's ID. IDs are UUIDs, so the
// first six characters are hex digits; lowercasing and dropping anything
// outside a-z, 0-9 keeps it a valid username (3-32 of a-z, 0-9, _) even
// if that ever changes.
export function deletedUsername(userId: string): string {
  const tail = userId
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "")
    .slice(0, 6);
  return `deleted_${tail}`;
}
