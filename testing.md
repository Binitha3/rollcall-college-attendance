# Rollcall — Testing team prompt

Validate the role-based browser workspaces against a staging Supabase project with separate student and teacher accounts. Report reproducible steps, expected vs. actual results, and severity for any failures. Do not use real student records in test fixtures.

## Browser authentication and role separation
- Sign up a student with a display name and student account type; confirm the profile stores that name and has the database-default `student` role after email confirmation.
- Sign up with teacher account type; confirm it records only a role request and still receives student permissions until an administrator promotes the account.
- Sign in with the matching account type and verify the greeting uses the user's given name. Sign in with the wrong type and confirm access is rejected and the session is cleared.
- Sign out and verify the previous user's name and records are cleared.
- Sign in as a teacher account promoted by an administrator. Confirm only the teacher workspace appears and its courses are scoped to that teacher.
- Sign in as a different student and verify the first student's courses and attendance are not visible.
- Verify an account with no courses or attendance sees an empty state, not seeded names, schedules, courses, or totals.
- Verify profile, data query, signup, and sign-in failures are shown clearly without falling back to fabricated data.

## Local demo workspaces
- Open the teacher demo and confirm all 44 supplied sample records, summary counts, and class/subject/student filters work.
- Open the student demo and confirm it shows only the first sample student's own two records.
- Verify the teacher demo generates a static sample QR and the student demo accepts that code via camera where supported or manual entry. Confirm this does not add attendance or change the supplied CSV.
- Submit a demo excuse request and supporting-document filename, review it in teacher demo, and verify the student sees the decision. Reload and verify all demo activity is gone.
- Confirm each demo is visibly read-only, exits back to sign-in cleanly, and its demo interactions do not make Supabase data requests or persist data in browser storage.

## Student workspace
- Enroll a student in a test course, add test sessions and attendance using the approved backend flow, and verify totals and per-course percentages match the database.
- Confirm non-enrolled courses and other students' attendance are not exposed.
- Confirm the student's Rollcall ID is copied correctly and can be used by a teacher to enroll them.
- Verify the browser does not submit attendance or claim web check-in is secure. Complete check-in only in the native app with an approved device.
- Submit an event-related excuse request for an enrolled course, with and without a supporting document. Confirm the request is visible only to the student and that course's teacher.
- Verify only PDF/JPEG/PNG files up to 5 MB are accepted; reject invalid signatures, oversized files, cross-user paths, and uploads to requests that are not pending.
- Approve an excuse and verify the student sees the decision, matching un-attended sessions are excluded from the attendance denominator, and no attendance row is created. Confirm declining leaves attendance unchanged.
- Confirm an unrelated teacher cannot read, sign, or download the attached document.

## Teacher workspace
- Create a course and verify it is assigned to the signed-in teacher and appears after refresh.
- Enroll a student using their Rollcall ID. Verify duplicate or invalid enrollment errors are shown and data refreshes after success.
- Start and close a class session. Confirm only courses owned by that teacher can be managed.
- Confirm the displayed QR is generated from the Edge Function payload, refreshes within the 5-second token window, and is readable by the native app.
- Confirm starting a session reveals the live QR controls and an enrolled student scans it with the approved native app to complete signed check-in.
- Confirm current session check-in counts reflect actual attendance rows.
- Review and approve/decline an excuse request and confirm a teacher cannot review requests for another teacher's course.
- Approve a pending device for an enrolled student. Verify an unrelated teacher cannot approve it.
- Test accounts with no courses and no pending devices; verify helpful empty states.

## Security and backend
- Confirm RLS prevents anonymous access and prevents authenticated users from reading session secrets or challenges.
- Confirm a student cannot create/close a teacher session, enroll another user, approve a device, or read another student's attendance.
- Confirm teacher sessions are restricted to the teacher assigned to that course, and only one session per course can be open.
- Confirm QR HMAC tokens generated in the current 5-second server slot are accepted, stale/future slots outside the ±1-slot window are rejected, and a closed session rejects check-in.
- Confirm a valid P-256 device signature and one-time challenge are required; expired/reused challenges and revoked devices are rejected.
- Confirm concurrent requests cannot create duplicate attendance for a student/session and a closed session cannot accept a racing check-in.
- Verify platform attestation before representing a key as hardware-backed. Android Key Attestation and Apple App Attest verification are not implemented by the current service.
- The browser dashboard uses Supabase records and teacher Edge Function actions, but secure attendance check-in is tested through the native client.

## Quality and accessibility
- Test keyboard-only navigation, visible focus, labels, status announcements, and readable contrast.
- Inspect narrow mobile, tablet, and desktop layouts.
- Run `npm run typecheck` in `mobile/` and build a native development client. Expo Go cannot load the custom signing module. iOS compilation requires macOS/Xcode or a remote EAS build.
- Recheck `npm audit` before release. It currently reports 15 high-severity Expo/Metro dependency findings; the suggested automatic fix downgrades Expo and React Native across major versions.
