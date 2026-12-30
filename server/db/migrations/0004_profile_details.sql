-- =====================================================================
-- 0004: profile details: a student's ID number, a club's faculty adviser
-- =====================================================================

-- Both are set when the account is created (the seed, or the import that
-- loads accounts) and shown on the Profile page. There is no endpoint to
-- change them: they come from college records, not from the account holder.

ALTER TABLE users ADD COLUMN student_id text;
ALTER TABLE users ADD COLUMN faculty_adviser text;

ALTER TABLE users ADD CONSTRAINT users_student_id_for_students
  CHECK (student_id IS NULL OR (role = 'student' AND char_length(student_id) BETWEEN 1 AND 32));
ALTER TABLE users ADD CONSTRAINT users_faculty_adviser_for_organisers
  CHECK (faculty_adviser IS NULL OR (role = 'club' AND char_length(faculty_adviser) BETWEEN 1 AND 120));

-- One account per student ID, whatever the letter case it was typed in.
CREATE UNIQUE INDEX users_student_id_key ON users (upper(student_id)) WHERE student_id IS NOT NULL;
