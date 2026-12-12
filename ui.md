# Rollcall — UI team prompt

Implement Rollcall as a responsive, accessible web app using semantic HTML, CSS, and vanilla JavaScript.

## Required interface
- Email/password sign-in with account-type verification, and signup with display name plus requested student/teacher type. Teacher requests do not grant teacher privileges.
- Explicit local-only teacher and student demo buttons backed by the supplied read-only CSV; demo actions never update Supabase.
- Separate Student and Teacher/Admin workspaces selected from the authenticated Supabase profile; never provide a client-side role switch.
- Student overview with only their enrolled courses and attendance records from Supabase. Display empty states instead of sample people or totals.
- Student event-related excuse request form with an optional private PDF/JPEG/PNG letter or certificate, plus request status and teacher notes.
- Teacher workspace with only accessible courses, course creation, student enrollment by Rollcall ID, live session controls, server-generated QR codes, check-in counts, pending device approvals, and course-scoped excuse request review.
- Clearly separated teacher/student demo QR generation and scan preview; demo requests and check-ins never modify real attendance.
- Greet authenticated users by given name; show the saved profile role and clear user-specific content on logout or account change.
- Clear inline feedback for loading, success, empty, and error states; do not use alert-only feedback.

## Visual and interaction details
- Warm ivory, leafy green, deep ink, and restrained apricot accents; soft corners and simple surfaces.
- Strong focus indicators, labels for every form control, keyboard-friendly buttons, accessible status text, and mobile-friendly touch targets.
- Teacher QR tokens come from the server and refresh automatically. Do not describe rotating codes as complete anti-proxy security.
- Attendance check-in is performed only by the native app using an approved device; the browser dashboard must not fabricate or write check-in records.
- Show students how to open the native app to scan a live class QR. Demo QR scans in the browser must be clearly labeled and must not imply a real check-in.
- Use a minimal system font stack (Inter, Aptos, Segoe UI) consistently for headings, data, and controls.
- Respect Supabase row-level security and the authenticated user's profile role; do not put service-role credentials in the browser.

## Delivery
- Keep the app easy to open and run locally.
- Verify role-based routing, account sign-in/out, role-scoped records, teacher session actions, and empty states.
