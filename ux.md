# Rollcall — UX team prompt

Map and refine the simplest useful attendance journey for students and teachers.

## Student journey
1. Sign in with an expected account type or create an account with a display name and student/teacher type; new profiles start with student permissions.
2. Land on a personal workspace containing only courses the student is enrolled in and their own recorded attendance.
3. If there are no enrollments or sessions yet, explain the next step rather than inventing sample data.
4. Request an excused absence for a course/event date and optionally upload a private supporting letter; track the teacher's decision.
5. Share the student's Rollcall ID with a teacher when enrollment is needed.
6. Scan live attendance QR codes in the native app using an approved device; the web workspace is read-only for real attendance.
7. Sign out and ensure the previous user's information is cleared.

## Teacher journey
1. Sign in as a teacher; the selected account type must match the saved profile role. A new teacher request remains student-scoped until administrator approval.
2. Create and manage only the teacher's assigned courses.
3. Enroll a student using their Rollcall ID.
4. Open or close a class session, share its current server-generated QR, and see actual check-in counts.
5. Review/approve/decline event-related excuse requests for courses they own.
6. Review and approve pending devices for enrolled students.

## UX principles
- Separate roles based on trusted profile data; never let a user grant themselves teacher/admin access through the browser.
- Refresh server-generated QR tokens within the backend's 5-second validity window. Explain that this discourages stale screenshots but cannot stop someone sharing a live code.
- Explain the 75% calculation as consecutive classes to attend, not as an unexplained number.
- Do not allow the web workspace to bypass the native device approval and signed check-in flow.
- Keep status, feedback, and recovery actions visible and understandable.
- Support keyboard operation, screen readers, and mobile layouts.
- Offer distinct, read-only teacher and student demo workspaces from the supplied CSV, clearly labeled as sample data.
- Keep demo QR generation/scanning and demo excuse requests in-memory only; the live student scan uses the native approved-device workflow.
- Keep user data scoped to the Supabase session and row-level security; never fall back to sample data in authenticated workspaces.
