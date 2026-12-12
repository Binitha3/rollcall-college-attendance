# Rollcall Security and Compliance Status

**Assessment date:** 2026-12-12
**Scope:** Repository-level review of the browser app, Supabase migrations and Edge Function, and Expo mobile client.

## Executive summary

The requested “OWASP 2026” Top 10 has not been published. The latest released OWASP Top 10 is [2025](https://owasp.org/Top10/2025/). This document uses that release, with [OWASP ASVS 5.0.0](https://asvs.owasp.org/) and [OWASP MASVS](https://mas.owasp.org/MASVS/) as verification references.

The security review found one medium-severity software supply-chain issue: the browser loaded executable dependencies from a mutable CDN URL without Subresource Integrity (SRI). This was addressed by pinning both browser scripts to exact versions and adding SHA-384 SRI hashes in [index.html](./index.html). The hashes were calculated from the pinned resources and browser loading was checked.

This is **not** a certification, penetration test, ASVS/MASVS verification, legal compliance determination, or “10/10” security rating. Repository inspection cannot establish the configuration or behavior of the deployed Supabase project, hosting platform, email provider, or mobile devices.

## Implemented controls visible in the repository

- **Authentication and roles:** Supabase Auth protects the browser workspace. The browser reads `profiles.role`; new accounts default to student, and users cannot grant themselves teacher/admin roles in the client.
- **Authorization and data access:** Supabase tables use Row Level Security policies. Teacher operations call the authenticated `rollcall` Edge Function, which validates the caller and checks role/course ownership before acting.
- **Attendance integrity:** Server-generated QR tokens use HMAC-SHA256 and short server-time slots. Attendance recording requires enrollment, an approved device, a one-time challenge signed with a P-256 key, an open session, and a database uniqueness constraint.
- **Excuse workflow and files:** Students can request an event-related excuse for an enrolled course; course teachers alone can review it. Approved excuses remain distinct from attendance. Optional PDF/JPEG/PNG documents are stored in a private bucket, capped at 5 MB, and checked by file signature before attachment.
- **Browser supply chain:** The Supabase SDK (`2.118.0`) and QR renderer (`qrcodejs 1.0.0`) are pinned and loaded with SHA-384 SRI and anonymous CORS in [index.html](./index.html). The Supabase version matches the mobile lockfile.
- **Demo isolation:** Teacher and student demo QR/request flows use in-memory state only. The demo QR does not create attendance, and demo files are never uploaded.
- **Data handling:** The web app renders profile and attendance data returned by Supabase, escapes dynamic HTML values, clears workspace content on logout/account change, and does not create fallback sample identities or attendance.
- **Server-side secrets:** The Edge Function reads its service-role key from server environment variables. A service-role key must never be embedded in browser or mobile code.

## OWASP Top 10:2025 control status

| Category | Repository evidence | Status / remaining verification |
|---|---|---|
| A01 Broken Access Control | RLS policies, profile-based workspaces, Edge Function role/ownership checks for excuse requests, private storage policies | Implemented in code; verify deployed policies and role-isolation tests against the live project. The `rollcall` function is deployed with JWT verification enabled. |
| A02 Security Misconfiguration | Public client key is used in the browser; service-role key is server-only by design | Partial; verify Supabase Auth settings, redirect allowlist, Edge Function JWT verification, production CORS, hosting security headers, and secret rotation. |
| A03 Software Supply Chain Failures | Exact CDN versions and SHA-384 SRI on browser scripts; mobile lockfile | Finding addressed; repeat dependency and vulnerability scans before release. SRI does not replace dependency maintenance. |
| A04 Cryptographic Failures | HMAC-SHA256 QR tokens, P-256 signed device challenges, HTTPS service endpoints | Partial; server-side Android Key Attestation and Apple App Attest are not implemented, so hardware-backed authenticity is not established by the server. |
| A05 Injection | Supabase query builder, parameterized database functions, HTML escaping for dynamic browser content | Code controls present; automated injection testing has not been performed. |
| A06 Insecure Design | Browser cannot create attendance records; secure check-in is restricted to the native device workflow; approval is separated from attendance; demo state is in-memory only | Design boundary present; complete threat modeling and privacy/data-retention review remain outstanding. |
| A07 Authentication Failures | Supabase Auth sessions, email/password browser sign-in, OTP-based native device enrollment, logout clearing | Partial; verify live confirmation, password policy, MFA requirements, rate limits, session settings, and account recovery configuration. |
| A08 Software or Data Integrity Failures | SRI protects loaded browser scripts; attendance tokens are generated server-side and records are unique per student/session | Partial; CI provenance, protected deployment pipeline, and production change controls were not assessed. |
| A09 Security Logging and Alerting Failures | Edge Function logs server-side failures | Partial; centralized log retention, alerting, access review, and incident-response procedures were not verified. |
| A10 Mishandling of Exceptional Conditions | Edge Function validates request shape, file size/type/signature, and review state; browser surfaces load/action failures | Partial; fuzzing, malware scanning, resilience, and failure-injection tests have not been performed. |

## Mobile verification boundary

The native client uses platform secure storage and requests Android Keystore/Secure Enclave keys. These implementation choices do not establish device integrity on their own. The Edge Function currently verifies possession of the submitted key but does **not** verify Android Key Attestation or Apple App Attest. Validate the applicable [MASVS](https://mas.owasp.org/MASVS/) controls on supported physical devices and add server-side attestation verification before claiming device hardware authenticity.

## Required deployment checks before production use

These are not provable from this repository and must be checked in the actual service and hosting accounts:

1. Confirm production Supabase RLS policies match the checked-in migrations; test anonymous, student, teacher, and admin access with separate accounts.
2. Confirm service-role credentials exist only in Supabase server-side secrets; `rollcall` is currently deployed with JWT verification enabled.
3. Configure exact production Auth Site URL and redirect allowlist entries. Require email confirmation and choose appropriate password, MFA, rate-limit, and session-expiry settings.
4. Configure HTTPS and review Content-Security-Policy, frame protection, HSTS, Referrer-Policy, and Permissions-Policy at the production host. No production host configuration was available in this review.
5. Restrict Edge Function CORS to intended web origins where practical. CORS is not authorization; all requests must continue to be authenticated and authorized server-side.
6. Re-run `npm audit` and review every finding against a supported, non-breaking dependency update before release. Prior development notes record high-severity Expo/Metro findings; their current status must be rechecked.
7. Establish log monitoring, incident response, access reviews, backup/restore testing, privacy notices, retention/deletion rules for uploaded documents, malware-scanning policy, and a process for reporting security issues. The current upload workflow does not scan for malware or automatically delete files.
8. Complete a separate legal/privacy assessment for applicable jurisdictions and student-data obligations. OWASP guidance alone does not establish regulatory compliance.

## Verification references

- [OWASP Top 10:2025](https://owasp.org/Top10/2025/)
- [OWASP ASVS 5.0.0](https://asvs.owasp.org/)
- [OWASP MASVS](https://mas.owasp.org/MASVS/)
- [Rollcall requirements](./requirement.md)
- [Rollcall security-relevant implementation notes](./development.md)
