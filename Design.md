# Rollcall — Design team prompt

Design a calm, cute, minimal attendance experience for a college community. The product has two roles: student and teacher. Keep the visual language warm and approachable without looking childish or sacrificing clarity.

## Visual direction
- Use a soft ivory background, deep ink text, leafy green as the primary action color, and a small apricot accent.
- Use rounded cards, generous whitespace, subtle borders, and light shadows. Avoid gradients, dense dashboards, and excessive decoration.
- Pair a friendly editorial heading style with a highly legible sans-serif for controls and data.
- Prefer a minimal system font stack: Inter, Aptos, then Segoe UI. Keep heading weights calm rather than extra-bold.
- Use small, simple line icons and clear labels; never rely on color alone to communicate status.

## Product surfaces
- Authentication: email/password sign-in with account-type verification, plus account creation with a display name and requested student/teacher type. Clearly explain that teacher access requires administrator approval.
- Student workspace: authenticated profile, enrolled course breakdown, actual attendance totals, and an empty state when records are not available.
- Student event request: course/date/reason form, optional private supporting letter/certificate, and visible review status.
- Teacher workspace: assigned courses, enrollment, session open/close controls, server-generated live QR codes, attendance counts, pending device approvals, and course-scoped event request review.
- Teacher and student workspaces are chosen from the authenticated Supabase profile; do not show role switching.
- Place separate local-only teacher and student demo options below authentication, with a clear read-only label, sample-data disclosure, teacher demo QR, and student demo scanner.
- Students use the native app for attendance check-in because it requires an approved device and signed challenge.

## Constraints
- Prioritize mobile layouts and accessible contrast, focus states, and touch targets.
- Reuse the same spacing, color, type, and component patterns throughout.
- Keep the teacher and student views visually related but make their different responsibilities unmistakable.
- Display only authenticated Supabase data; never imply that seeded names, courses, or attendance are real.
