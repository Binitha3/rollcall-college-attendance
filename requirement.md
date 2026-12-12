# Rollcall — Product requirements

## Product goal
Provide a college attendance platform with distinct student and teacher workspaces backed by each signed-in user's Supabase profile and records.

## Users
- **Student:** views their enrolled courses and attendance, shares their Rollcall ID for enrollment, and checks in using the approved native app.
- **Teacher:** manages their own courses, student enrollments, class sessions, and device approvals.
- **Administrator:** receives the teacher workspace capabilities allowed by their profile and database policies.

## Functional requirements
1. Determine an authenticated workspace from the user's saved `profiles.role`; never grant access from client-provided role data.
2. Account creation collects a display name and student/teacher account type. New profiles use the database's default `student` role. A teacher selection is a request only; an administrator verifies and promotes teacher accounts.
3. Sign-in asks for the account type and rejects a mismatch with the saved profile role. Greet authenticated users by their given name.
4. Show students only courses they are enrolled in and attendance records belonging to their account.
5. Calculate attendance totals and percentages from recorded class sessions and the signed-in student's attendance. Show an empty state when records do not exist; do not substitute sample values.
6. Teachers see only courses and sessions available to them through row-level security. They can create courses, enroll students by Rollcall ID, start or close sessions, and review pending device approvals through the authenticated Edge Function.
7. Generate teacher QR payloads through the server and refresh them within the token time window. A live QR does not prevent live relaying.
8. Record attendance only through the native secure check-in workflow, which requires enrollment, OTP verification, an approved device, a signed challenge, and a valid open session.
9. Let enrolled students submit course/date-based excused-absence requests for college events, workshops, medical reasons, or other approved activities. Teachers may approve or decline only requests for their courses.
10. Allow an optional private PDF/JPEG/PNG letter or certificate (maximum 5 MB) to be attached to a request. Only its student and course teacher may access it.
11. Treat approved excuses as excused, not attended: exclude matching sessions without a recorded check-in from the attendance denominator, and never fabricate an attendance row.
12. Provide separate read-only teacher and student demos using the supplied CSV. Teacher demo supports class, subject, and student filters and shows a static demo QR; student demo scans/enters that sample code and submits in-memory requests. Demo actions and selected filenames never write to Supabase or browser storage.
13. Clear user-specific UI and data on logout or account change. Never persist fabricated attendance or user records in browser storage.
14. Keep the interface responsive, keyboard accessible, and explicit about empty, loading, and error states.

## Platform boundaries
- The browser dashboard uses Supabase Auth, row-level-secured tables, and the `rollcall` Edge Function. It displays attendance but does not write student attendance records.
- New accounts are students by default. Teacher account type is a request only; teacher access is granted administratively. Never trust a role value supplied by an untrusted browser form.
- Course assignment, enrollment, excuse requests, and document access are scoped by database RLS and Edge Function authorization. Sample names and attendance appear only in the clearly labeled demo.
- Device-bound check-in is supported by the native Expo app in `mobile/`, not by the browser dashboard.
- The current schema is course-based. Year/branch/section cohorts and event scheduling are not implemented in the Supabase data model.

## Supabase attendance service
- Supabase profiles, courses, enrollments, class sessions, attendance, and device approvals are protected by Row Level Security.
- Teachers open sessions through an authenticated Edge Function. The function creates a server-side session secret and generates HMAC-SHA256 QR tokens in 5-second server-time slots; adjacent slots are accepted to allow network delay.
- Check-in is accepted only for an enrolled student with an approved device, a valid short-lived challenge signed by its P-256 key, a valid current/adjacent-slot QR token, and an open session. A database uniqueness constraint permits one attendance record per student per session.
- Device enrollment is pending until faculty approval. Approval revokes the student's previous approved device. Repeated device changes are flagged for review.
- Event-related excuse requests are stored in `attendance_excuse_requests`; RLS limits reads to the student and course teacher. The Edge Function validates enrollment and course ownership for create/review actions.
- Supporting documents use a private Storage bucket with per-student/request paths, a 5 MB cap, PDF/JPEG/PNG allowlist, and file-signature checks. No antivirus scan or automated retention/deletion policy is currently implemented.
- The Edge Function validates key possession but does not validate Android Key Attestation or Apple App Attest. Native key generation alone is not server-enforced proof of hardware backing.
- Expiring QR codes reduce stale screenshot reuse but do not prevent someone relaying a live code. Hardware-backed keys are platform-dependent and are not guaranteed on every device.

## Acceptance criteria
- Account creation requests a display name and student/teacher type; selecting teacher does not grant teacher permissions. Teacher accounts remain student-scoped until administrative promotion.
- The sign-in account type must match the saved profile role, and authenticated workspace headings greet users by given name.
- The separate local demo offers teacher and student experiences based only on the supplied CSV; the teacher can display a static demo QR and the student can scan it (or enter its sample code). Demo check-ins and approvals do not update the CSV or create real attendance.
- Students can request event-related absence approval for an enrolled course and optionally attach a private supporting document; teachers can approve/decline only for their own courses.
- An approved excuse is clearly distinguished from actual attendance and does not create an attendance row.
- A student's workspace shows only their enrolled courses and attendance values from Supabase; a new/unenrolled account sees a helpful empty state, not seeded records.
- A teacher's workspace shows only accessible courses, session/check-in counts, and pending device approvals. No preset people or attendance figures appear.
- Course creation, enrollment, session start/close, and device approval report backend errors and refresh from Supabase after success.
- A teacher's live QR is generated from the Edge Function token payload and refreshes automatically.
- The teacher can review only their course's excuse requests, and students can see the final decision and teacher note.
- Supporting documents are private, size/type checked, and downloadable only by the student and course teacher.
- Logout removes the signed-in user's workspace data from the page. A different signed-in user sees only their own role and records.
- Web login does not bypass the native device approval and signed check-in requirements.
