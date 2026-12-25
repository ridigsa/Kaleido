/** The shape of a user that is safe to send to the browser. */
export function publicUser(row) {
  return {
    id: row.id,
    email: row.email,
    fullName: row.full_name,
    role: row.role,
    orgName: row.org_name ?? null,
  };
}
