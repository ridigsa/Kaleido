/** The shape of a user that is safe to send to the browser. */
export function publicUser(row) {
  return {
    id: row.id,
    email: row.email,
    fullName: row.full_name,
    role: row.role,
    orgName: row.org_name ?? null,
    orgType: row.org_type ?? null,
    studentId: row.student_id ?? null,
    facultyAdviser: row.faculty_adviser ?? null,
    mustChangePassword: row.must_change_password ?? false,
  };
}
