(function () {
  "use strict";

  const SUPABASE_URL = "https://yziezjjctpfllbsdqdqk.supabase.co";
  const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_BWwv7mhm1QepijaHOpMOKw_JLkB0YiR";
  const EXCUSE_DOCUMENT_BUCKET = "attendance-excuse-documents";
  const MAX_EXCUSE_DOCUMENT_BYTES = 5 * 1024 * 1024;
  const EXCUSE_DOCUMENT_TYPES = new Map([
    ["application/pdf", "pdf"],
    ["image/jpeg", "jpg"],
    ["image/png", "png"]
  ]);
  const DEMO_QR_PAYLOAD = "ROLLCALL-DEMO-CHECKIN-v1";
  const TARGET_PERCENT = 75;
  const supabaseClient = window.supabase && typeof window.supabase.createClient === "function"
    ? window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY)
    : null;

  const $ = (selector, root = document) => root.querySelector(selector);
  let authMode = "sign-in";
  let activeSession = null;
  let activeDemoRole = null;
  let demoAttendanceRows = [];
  let demoExcuseRequests = [];
  let demoCheckInRecorded = false;
  let demoCameraStream = null;
  let demoScanTimer = null;
  let demoScanInProgress = false;
  let demoEntryInProgress = false;
  let workspaceRequest = 0;
  let liveSessions = [];
  let liveTokenTimer = null;
  let tokenRefreshInProgress = false;

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, (character) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    })[character]);
  }

  function showAuthMessage(message, type) {
    const element = $("#auth-message");
    element.textContent = message;
    element.className = `inline-message auth-message${type ? ` ${type}` : ""}`;
  }

  function showWorkspaceMessage(message, type) {
    const element = $("#workspace-message");
    element.textContent = message;
    element.className = `workspace-message${type ? ` ${type}` : ""}`;
  }

  function setAuthMode() {
    const signingUp = authMode === "sign-up";
    const nameField = $("#auth-name-field");
    nameField.classList.toggle("is-hidden", !signingUp);
    $("#auth-name").required = signingUp;
    $("#auth-role-label").textContent = signingUp ? "I am creating an account as" : "Sign in as";
    $("#auth-title").textContent = signingUp ? "Create your account" : "Welcome back";
    $("#auth-submit").textContent = signingUp ? "Create account" : "Sign in";
    $("#auth-password").setAttribute("autocomplete", signingUp ? "new-password" : "current-password");
    $("#auth-mode-toggle").textContent = signingUp
      ? "Already have an account? Sign in"
      : "New to Rollcall? Create an account";
    updateAuthRoleNote();
    showAuthMessage("", "");
  }

  function updateAuthRoleNote() {
    const showTeacherNote = authMode === "sign-up" && $("#auth-role").value === "teacher";
    $("#auth-role-note").classList.toggle("is-hidden", !showTeacherNote);
  }

  function givenName(value) {
    return String(value || "").trim().split(/\s+/)[0] || "";
  }

  function showSignedOut(message = "") {
    workspaceRequest += 1;
    stopDemoScanner();
    activeSession = null;
    activeDemoRole = null;
    demoAttendanceRows = [];
    liveSessions = [];
    if (liveTokenTimer) window.clearInterval(liveTokenTimer);
    liveTokenTimer = null;
    $("#profile-name").textContent = "";
    $("#profile-role").textContent = "";
    $("#account-signout").textContent = "Log out";
    $("#refresh-workspace").classList.remove("is-hidden");
    $("#app-main").innerHTML = "";
    showWorkspaceMessage("", "");
    $("#app-shell").classList.add("is-hidden");
    $("#auth-screen").classList.remove("is-hidden");
    if (message) showAuthMessage(message, "success");
  }

  function enterWorkspace(session) {
    activeSession = session;
    activeDemoRole = null;
    demoAttendanceRows = [];
    $("#account-signout").textContent = "Log out";
    $("#refresh-workspace").classList.remove("is-hidden");
    $("#auth-screen").classList.add("is-hidden");
    $("#app-shell").classList.remove("is-hidden");
    $("#profile-name").textContent = "Loading profile…";
    $("#profile-role").textContent = "";
    $("#app-main").innerHTML = `<div class="workspace-loading" role="status">Loading your workspace…</div>`;
    return loadWorkspace(session);
  }

  function roleLabel(role) {
    if (role === "admin") return "Administrator";
    return role === "teacher" ? "Teacher" : "Student";
  }

  async function rows(query) {
    const { data, error } = await query;
    if (error) throw error;
    return data || [];
  }

  async function rollcallAction(action, values = {}) {
    if (!supabaseClient) throw new Error("Supabase is not configured.");
    const { data, error } = await supabaseClient.functions.invoke("rollcall", {
      body: { action, ...values }
    });
    if (error) throw new Error(error.message || "The Rollcall service rejected the request.");
    if (!data) throw new Error("The Rollcall service returned an empty response.");
    if (data.error) throw new Error(data.error);
    return data;
  }

  function attendancePercent(attended, held) {
    return held ? Math.round((attended / held) * 100) : null;
  }

  function formatDate(value) {
    const date = new Date(value);
    return Number.isNaN(date.getTime())
      ? "Date unavailable"
      : date.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
  }

  function localDateKey(value) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "";
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  }

  function excuseReasonLabel(reason) {
    return ({
      college_event: "College event",
      workshop: "Workshop or hackathon",
      medical: "Medical",
      other: "Other approved activity"
    })[reason] || "Other";
  }

  function statusLabel(status) {
    return status === "approved" ? "Approved" : status === "denied" ? "Declined" : "Pending";
  }

  function getExcusedSessionIds(sessions, attendance, requests) {
    const approvedDates = new Set(requests
      .filter((request) => request.status === "approved")
      .map((request) => `${request.course_id}:${request.event_date}`));
    const attendedSessionIds = new Set(attendance.map((record) => record.session_id));
    return new Set(sessions
      .filter((session) => approvedDates.has(`${session.course_id}:${localDateKey(session.started_at)}`)
        && !attendedSessionIds.has(session.id))
      .map((session) => session.id));
  }

  function renderStudent(profile, user, courses, sessions, attendance, excuseRequests) {
    const enrolledIds = new Set(courses.map((course) => course.id));
    const relevantSessions = sessions.filter((session) => enrolledIds.has(session.course_id));
    const relevantAttendance = attendance.filter((record) => enrolledIds.has(record.course_id));
    const excusedSessionIds = getExcusedSessionIds(relevantSessions, relevantAttendance, excuseRequests);
    const countableSessions = relevantSessions.filter((session) => !excusedSessionIds.has(session.id));
    const totalHeld = countableSessions.length;
    const totalAttended = relevantAttendance.length;
    const percent = attendancePercent(totalAttended, totalHeld);
    const totalExcused = excusedSessionIds.size;
    const displayName = givenName(profile.display_name);
    const courseCards = courses.length
      ? courses.map((course) => {
        const allCourseSessions = relevantSessions.filter((session) => session.course_id === course.id);
        const courseSessions = allCourseSessions.filter((session) => !excusedSessionIds.has(session.id));
        const courseAttendance = relevantAttendance.filter((record) => record.course_id === course.id);
        const courseExcused = allCourseSessions.length - courseSessions.length;
        const coursePercent = attendancePercent(courseAttendance.length, courseSessions.length);
        const openSession = courseSessions.find((session) => session.is_open);
        return `<article class="card course-record">
          <div class="course-record-heading">
            <div><h3>${escapeHtml(course.name)}</h3><span>${escapeHtml(course.code)}</span></div>
            <span class="record-status${openSession ? " is-live" : ""}">${openSession ? "In progress" : "No live class"}</span>
          </div>
          <div class="record-metrics">
            <div><strong>${courseAttendance.length}</strong><span>attended</span></div>
            <div><strong>${Math.max(0, courseSessions.length - courseAttendance.length)}</strong><span>missed</span></div>
            <div><strong>${courseExcused}</strong><span>excused</span></div>
            <div><strong>${coursePercent === null ? "—" : `${coursePercent}%`}</strong><span>attendance</span></div>
          </div>
          ${openSession ? `<p class="record-detail">Class started ${escapeHtml(formatDate(openSession.started_at))}.</p>` : ""}
        </article>`;
      }).join("")
      : `<div class="card empty-state">
          <h3>No courses yet</h3>
          <p>Your enrolled classes will appear here. Ask a teacher to enroll your Rollcall ID.</p>
        </div>`;
    const excuseCourseOptions = courses.map((course) =>
      `<option value="${escapeHtml(course.id)}">${escapeHtml(course.name)} (${escapeHtml(course.code)})</option>`
    ).join("");
    const excuseItems = excuseRequests.length
      ? excuseRequests.map((request) => {
        const course = courses.find((item) => item.id === request.course_id);
        return `<li class="absence-request-item">
          <div><strong>${escapeHtml(request.event_name)} · ${escapeHtml(course ? course.name : "Course")}</strong>
            <span>${escapeHtml(formatDate(`${request.event_date}T12:00:00`))} · ${escapeHtml(excuseReasonLabel(request.reason))} · ${escapeHtml(statusLabel(request.status))}</span>
            ${request.details ? `<span>${escapeHtml(request.details)}</span>` : ""}
            ${request.review_note ? `<span>Teacher note: ${escapeHtml(request.review_note)}</span>` : ""}
            ${request.attachment_path
              ? `<button class="text-button" type="button" data-action="download-excuse-document" data-file-path="${escapeHtml(request.attachment_path)}">Download your document</button>`
              : request.status === "pending" ? `<form class="workspace-form excuse-attachment-form attach-excuse-document-form">
                  <input type="hidden" name="request_id" value="${escapeHtml(request.id)}">
                  <label class="field-label">Add supporting letter (optional)
                    <input class="form-control" name="document" type="file" accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png" required>
                  </label>
                  <button class="button button-secondary" type="submit">Upload document</button>
                </form>` : ""}
          </div>
        </li>`;
      }).join("")
      : `<li class="empty-inline">No event-related absence requests yet.</li>`;

    return `<section class="workspace-heading">
      <p class="eyebrow">STUDENT WORKSPACE</p>
      <h1>${displayName ? `Welcome, ${escapeHtml(displayName)}` : "Welcome"}</h1>
      <p class="subheading">Your courses and attendance, based on your Rollcall account.</p>
    </section>
    <section class="summary-grid workspace-summary" aria-label="Your attendance summary">
      <article class="card summary-record">
        <span>Attendance</span>
        <strong>${percent === null ? "—" : `${percent}%`}</strong>
        <small>${percent === null ? "No countable class sessions yet" : `${totalAttended} attended out of ${totalHeld} countable sessions · ${totalExcused} excused`}</small>
      </article>
      <article class="card summary-record">
        <span>Enrolled courses</span>
        <strong>${courses.length}</strong>
        <small>Only your enrolled classes</small>
      </article>
      <article class="card summary-record rollcall-id-card">
        <span>Your Rollcall ID</span>
        <code>${escapeHtml(user.id)}</code>
        <button class="text-button" type="button" data-action="copy-id">Copy ID</button>
      </article>
    </section>
    <section class="workspace-section">
      <div class="section-heading"><div><p class="eyebrow">YOUR CLASSES</p><h2>Enrolled courses</h2></div></div>
      <div class="course-record-list">${courseCards}</div>
    </section>
    <section class="card absence-request-panel" aria-labelledby="student-excuse-title">
      <div class="panel-heading">
        <span class="panel-icon absence-request-icon" aria-hidden="true">✉</span>
        <div><p class="eyebrow">EVENTS AND APPROVED ACTIVITIES</p><h2 id="student-excuse-title">Request an excused absence</h2></div>
      </div>
      ${courses.length ? `<form id="create-excuse-request-form" class="workspace-form excuse-request-form">
        <label class="field-label" for="excuse-course">Course</label>
        <select class="form-control" id="excuse-course" name="course_id" required>${excuseCourseOptions}</select>
        <label class="field-label" for="excuse-date">Event or class date</label>
        <input class="form-control" id="excuse-date" name="event_date" type="date" required>
        <label class="field-label" for="excuse-name">Event or activity</label>
        <input class="form-control" id="excuse-name" name="event_name" maxlength="120" required>
        <label class="field-label" for="excuse-reason">Reason</label>
        <select class="form-control" id="excuse-reason" name="reason" required>
          <option value="college_event">College event</option>
          <option value="workshop">Workshop or hackathon</option>
          <option value="medical">Medical</option>
          <option value="other">Other approved activity</option>
        </select>
        <label class="field-label" for="excuse-details">Details (optional)</label>
        <textarea class="form-control" id="excuse-details" name="details" maxlength="1000" rows="3"></textarea>
        <label class="field-label" for="excuse-document">Supporting letter or certificate (optional)</label>
        <input class="form-control" id="excuse-document" name="document" type="file" accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png">
        <p class="form-hint">PDF, JPG, or PNG · up to 5 MB. Only you and the teacher for this course can access it.</p>
        <button class="button button-primary" type="submit">Submit request</button>
      </form>` : `<p class="form-hint">Enroll in a course before requesting an excused absence.</p>`}
      <div class="student-absence-requests"><h3>Your requests</h3><ul class="absence-request-list">${excuseItems}</ul></div>
    </section>
    <aside class="card info-panel">
      <h2>Scan your class QR</h2>
      <p>Open the Rollcall mobile app and choose Scan QR code. Check-in uses your approved device and a signed challenge; this browser dashboard never records attendance.</p>
    </aside>`;
  }

  function renderTeacher(profile, courses, sessions, enrollments, attendance, devices, excuseRequests, studentProfiles) {
    const isAdmin = profile.role === "admin";
    const studentNames = new Map(studentProfiles.map((student) => [student.id, student.display_name]));
    const courseCards = courses.length
      ? courses.map((course) => {
        const courseSessions = sessions.filter((session) => session.course_id === course.id);
        const openSession = courseSessions.find((session) => session.is_open);
        const enrolledCount = enrollments.filter((item) => item.course_id === course.id).length;
        const checkinCount = openSession
          ? attendance.filter((item) => item.session_id === openSession.id).length
          : 0;
        return `<article class="card teacher-course-record">
          <div class="course-record-heading">
            <div><h3>${escapeHtml(course.name)}</h3><span>${escapeHtml(course.code)}</span></div>
            <span class="record-status${openSession ? " is-live" : ""}">${openSession ? "Session open" : "No live session"}</span>
          </div>
          <div class="record-metrics teacher-record-metrics">
            <div><strong>${enrolledCount}</strong><span>enrolled</span></div>
            <div><strong>${courseSessions.length}</strong><span>sessions held</span></div>
            ${openSession ? `<div><strong>${checkinCount}</strong><span>checked in</span></div>` : ""}
          </div>
          ${openSession ? `<div class="live-session">
            <div class="session-qr" data-session-qr="${escapeHtml(openSession.id)}" role="img" aria-label="Live attendance QR for ${escapeHtml(course.name)}"></div>
            <p data-token-status>Loading the live attendance code…</p>
            <p class="record-detail">Session started ${escapeHtml(formatDate(openSession.started_at))}.</p>
            <button class="button button-quiet" type="button" data-action="close-session" data-session-id="${escapeHtml(openSession.id)}">Close session</button>
          </div>` : `<button class="button button-primary" type="button" data-action="start-session" data-course-id="${escapeHtml(course.id)}">Start session & show QR</button>`}
          <p class="record-detail">${courseSessions.length ? `Latest session: ${escapeHtml(formatDate(courseSessions[0].started_at))}` : "No sessions have been held yet."}</p>
        </article>`;
      }).join("")
      : `<div class="card empty-state">
          <h3>No courses assigned</h3>
          <p>Create a course to start organizing your own classes and attendance.</p>
        </div>`;

    const deviceItems = devices.length
      ? devices.map((device) => `<li class="device-record">
          <div><strong>Student device</strong><span>${escapeHtml(device.student_id)}</span><small>${device.risk_flag ? "Review device changes before approval" : "Awaiting approval"}</small></div>
          <button class="button button-secondary" type="button" data-action="approve-device" data-device-id="${escapeHtml(device.id)}">Approve</button>
        </li>`).join("")
      : `<li class="empty-inline">No pending device approvals for your enrolled students.</li>`;

    const courseOptions = courses.map((course) =>
      `<option value="${escapeHtml(course.id)}">${escapeHtml(course.name)} (${escapeHtml(course.code)})</option>`
    ).join("");
    const excuseItems = excuseRequests.length
      ? excuseRequests.map((request) => {
        const course = courses.find((item) => item.id === request.course_id);
        const studentName = studentNames.get(request.student_id) || request.student_id;
        const pending = request.status === "pending";
        return `<article class="absence-review-card" data-excuse-request="${escapeHtml(request.id)}">
          <div class="absence-review-top">
            <div><strong>${escapeHtml(request.event_name)} · ${escapeHtml(course ? course.name : "Course")}</strong>
              <span>${escapeHtml(studentName)} · ${escapeHtml(formatDate(`${request.event_date}T12:00:00`))}</span>
              <span>${escapeHtml(excuseReasonLabel(request.reason))} · ${escapeHtml(statusLabel(request.status))}</span>
            </div>
          </div>
          ${request.details ? `<p>${escapeHtml(request.details)}</p>` : ""}
          ${request.attachment_path
            ? `<button class="text-button" type="button" data-action="download-excuse-document" data-file-path="${escapeHtml(request.attachment_path)}">Download supporting document</button>`
            : `<p class="form-hint">No supporting document attached.</p>`}
          ${pending ? `<label class="sr-only" for="review-note-${escapeHtml(request.id)}">Optional review note</label>
            <textarea class="form-control excuse-review-note" id="review-note-${escapeHtml(request.id)}" maxlength="500" rows="2" placeholder="Optional note for the student"></textarea>
            <div class="absence-review-actions">
              <button class="button absence-approve" type="button" data-action="review-excuse-request" data-request-id="${escapeHtml(request.id)}" data-decision="approved">Approve as excused</button>
              <button class="button absence-decline" type="button" data-action="review-excuse-request" data-request-id="${escapeHtml(request.id)}" data-decision="denied">Decline</button>
            </div>` : `<p>${request.review_note ? `Teacher note: ${escapeHtml(request.review_note)}` : "No teacher note was added."}</p>`}
        </article>`;
      }).join("")
      : `<p class="absence-empty">No event-related absence requests to review.</p>`;

    return `<section class="workspace-heading">
      <p class="eyebrow">${isAdmin ? "ADMINISTRATOR WORKSPACE" : "TEACHER WORKSPACE"}</p>
      <h1>${givenName(profile.display_name) ? `Welcome, ${escapeHtml(givenName(profile.display_name))}` : `Welcome, ${isAdmin ? "administrator" : "teacher"}`}</h1>
      <p class="subheading">Manage your courses, class sessions, and student device approvals.</p>
    </section>
    <section class="teacher-forms">
      <article class="card workspace-form-card">
        <p class="eyebrow">COURSE SETUP</p>
        <h2>Create a course</h2>
        <form id="create-course-form" class="workspace-form">
          <label class="field-label" for="course-name">Course name</label>
          <input class="form-control" id="course-name" name="name" maxlength="120" required>
          <label class="field-label" for="course-code">Course code</label>
          <input class="form-control" id="course-code" name="code" maxlength="24" pattern="[A-Za-z0-9 -]{2,24}" required>
          <button class="button button-primary" type="submit">Create course</button>
        </form>
      </article>
      <article class="card workspace-form-card">
        <p class="eyebrow">STUDENT ENROLLMENT</p>
        <h2>Enroll a student</h2>
        ${courses.length ? `<form id="enroll-student-form" class="workspace-form">
          <label class="field-label" for="enroll-course">Course</label>
          <select class="form-control" id="enroll-course" name="course_id" required>${courseOptions}</select>
          <label class="field-label" for="student-id">Student Rollcall ID</label>
          <input class="form-control" id="student-id" name="student_id" autocomplete="off" placeholder="Paste the student's UUID" required>
          <button class="button button-secondary" type="submit">Enroll student</button>
        </form>` : `<p class="form-hint">Create a course before enrolling students. Students can copy their Rollcall ID from their workspace.</p>`}
      </article>
    </section>
    <section class="workspace-section">
      <div class="section-heading"><div><p class="eyebrow">YOUR CLASSROOM</p><h2>Courses and sessions</h2></div></div>
      <div class="teacher-course-list">${courseCards}</div>
    </section>
    <section class="workspace-section">
      <div class="section-heading"><div><p class="eyebrow">DEVICE REVIEW</p><h2>Pending approvals</h2></div></div>
      <article class="card device-list-card"><ul class="device-list">${deviceItems}</ul></article>
    </section>
    <section class="workspace-section">
      <div class="section-heading"><div><p class="eyebrow">EVENTS AND APPROVED ACTIVITIES</p><h2>Excused absence requests</h2></div>
        <span class="tracker-count">${excuseRequests.filter((request) => request.status === "pending").length} pending</span>
      </div>
      <div class="teacher-absence-list">${excuseItems}</div>
    </section>`;
  }

  function parseCsv(text) {
    const records = [];
    let record = [];
    let field = "";
    let quoted = false;

    for (let index = 0; index < text.length; index += 1) {
      const character = text[index];
      if (quoted) {
        if (character === '"' && text[index + 1] === '"') {
          field += '"';
          index += 1;
        } else if (character === '"') {
          quoted = false;
        } else {
          field += character;
        }
      } else if (character === '"' && field.length === 0) {
        quoted = true;
      } else if (character === ",") {
        record.push(field);
        field = "";
      } else if (character === "\n" || character === "\r") {
        if (character === "\r" && text[index + 1] === "\n") index += 1;
        record.push(field);
        if (record.some((value) => value.length)) records.push(record);
        record = [];
        field = "";
      } else {
        field += character;
      }
    }

    if (quoted) throw new Error("The demo attendance file contains an unfinished quoted field.");
    if (field.length || record.length) {
      record.push(field);
      if (record.some((value) => value.length)) records.push(record);
    }
    return records;
  }

  async function fetchDemoAttendance() {
    const response = await fetch("./demo/attendance.csv", { cache: "no-store" });
    if (!response.ok) throw new Error("Could not load the demo attendance file. Refresh the page and try again.");
    const records = parseCsv(await response.text());
    const headers = records.shift();
    const expectedHeaders = [
      "attendance_id", "student_id", "student_name", "class",
      "section", "subject", "session_date", "attendance_status"
    ];
    if (!headers || expectedHeaders.some((header) => !headers.includes(header))) {
      throw new Error("The demo attendance file is missing required columns.");
    }

    const headerIndexes = Object.fromEntries(headers.map((header, index) => [header, index]));
    const allowedStatuses = new Set(["Present", "Absent", "Late"]);
    const rows = records.map((record) => ({
      attendanceId: record[headerIndexes.attendance_id],
      studentId: record[headerIndexes.student_id],
      studentName: record[headerIndexes.student_name],
      className: record[headerIndexes.class],
      section: record[headerIndexes.section],
      subject: record[headerIndexes.subject],
      date: record[headerIndexes.session_date],
      status: record[headerIndexes.attendance_status]
    }));
    if (!rows.length || rows.some((row) =>
      Object.values(row).some((value) => !value) ||
      !allowedStatuses.has(row.status) ||
      Number.isNaN(Date.parse(`${row.date}T00:00:00`))
    )) {
      throw new Error("The demo attendance file contains an empty or invalid attendance record.");
    }
    return rows;
  }

  function demoDate(value) {
    const date = new Date(`${value}T00:00:00`);
    return Number.isNaN(date.getTime())
      ? "Date unavailable"
      : date.toLocaleDateString(undefined, { dateStyle: "medium" });
  }

  function activateDemo(role, rows) {
    activeSession = null;
    activeDemoRole = role;
    demoAttendanceRows = rows;
    workspaceRequest += 1;
    liveSessions = [];
    if (liveTokenTimer) window.clearInterval(liveTokenTimer);
    liveTokenTimer = null;
    $("#auth-screen").classList.add("is-hidden");
    $("#app-shell").classList.remove("is-hidden");
    $("#profile-name").textContent = role === "teacher" ? "Teacher demo" : rows[0].studentName;
    $("#profile-role").textContent = `${roleLabel(role)} demo`;
    $("#account-signout").textContent = "Exit demo";
    $("#refresh-workspace").classList.remove("is-hidden");
    showWorkspaceMessage("Demo mode — sample data is read-only and is not saved.", "");
    renderDemoWorkspace();
  }

  function renderDemoWorkspace() {
    stopDemoScanner();
    if (activeDemoRole === "teacher") {
      $("#app-main").innerHTML = renderTeacherDemo(demoAttendanceRows);
      applyTeacherDemoFilters();
      renderDemoQr();
    } else if (activeDemoRole === "student") {
      $("#app-main").innerHTML = renderStudentDemo(demoAttendanceRows);
    }
  }

  function renderDemoQr() {
    const container = $("#demo-teacher-qr");
    const status = $("#demo-qr-status");
    if (!container || !status) return;
    if (typeof window.QRCode !== "function") {
      status.textContent = "The QR renderer did not load. Refresh the page to try again.";
      return;
    }
    container.replaceChildren();
    new window.QRCode(container, {
      text: DEMO_QR_PAYLOAD,
      width: 164,
      height: 164,
      colorDark: "#29362f",
      colorLight: "#fffdf8",
      correctLevel: window.QRCode.CorrectLevel.M
    });
    status.textContent = "Static demo QR · no real check-in";
  }

  function recordDemoScan(payload) {
    const status = $("#demo-scan-status");
    if (payload !== DEMO_QR_PAYLOAD) {
      if (status) status.textContent = "That is not the teacher demo QR. Scan the code shown in the teacher demo.";
      return false;
    }
    demoCheckInRecorded = true;
    if (status) status.textContent = "Demo QR scanned successfully. No real attendance was recorded.";
    showWorkspaceMessage("Demo QR scanned. Secure live attendance still uses the approved mobile app.", "success");
    stopDemoScanner();
    return true;
  }

  function stopDemoScanner() {
    if (demoScanTimer) window.clearInterval(demoScanTimer);
    demoScanTimer = null;
    demoScanInProgress = false;
    if (demoCameraStream) demoCameraStream.getTracks().forEach((track) => track.stop());
    demoCameraStream = null;
    const video = $("#demo-scanner-video");
    if (video) {
      video.srcObject = null;
      video.classList.add("is-hidden");
    }
    $("#demo-scanner-placeholder")?.classList.remove("is-hidden");
    document.querySelector('[data-action="start-demo-scan"]')?.classList.remove("is-hidden");
    document.querySelector('[data-action="stop-demo-scan"]')?.classList.add("is-hidden");
  }

  async function startDemoScanner() {
    const status = $("#demo-scan-status");
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== "function") {
      if (status) status.textContent = "Camera access is unavailable in this browser. Use the sample code field instead.";
      return;
    }
    if (typeof window.BarcodeDetector !== "function") {
      if (status) status.textContent = "QR scanning is not supported in this browser. Use the sample code field instead.";
      return;
    }
    try {
      const video = $("#demo-scanner-video");
      const detector = new window.BarcodeDetector({ formats: ["qr_code"] });
      demoCameraStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" } },
        audio: false
      });
      video.srcObject = demoCameraStream;
      await video.play();
      video.classList.remove("is-hidden");
      $("#demo-scanner-placeholder").classList.add("is-hidden");
      document.querySelector('[data-action="start-demo-scan"]').classList.add("is-hidden");
      document.querySelector('[data-action="stop-demo-scan"]').classList.remove("is-hidden");
      if (status) status.textContent = "Point the camera at the teacher demo QR.";
      demoScanTimer = window.setInterval(async () => {
        if (demoScanInProgress || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return;
        demoScanInProgress = true;
        try {
          const codes = await detector.detect(video);
          if (codes.length && recordDemoScan(codes[0].rawValue)) stopDemoScanner();
        } catch (error) {
          console.error("Could not read the demo QR frame.", error);
          if (status) status.textContent = "Could not read the QR. Adjust the camera or use the sample code field.";
        } finally {
          demoScanInProgress = false;
        }
      }, 300);
    } catch (error) {
      console.error("Could not start the demo QR scanner.", error);
      stopDemoScanner();
      if (status) status.textContent = "Camera permission is needed to scan. Allow access or enter the sample code.";
    }
  }

  function renderTeacherDemo(rows) {
    const presentCount = rows.filter((row) => row.status === "Present").length;
    const absentCount = rows.filter((row) => row.status === "Absent").length;
    const lateCount = rows.filter((row) => row.status === "Late").length;
    const participation = rows.length ? Math.round(((presentCount + lateCount) / rows.length) * 100) : 0;
    const studentCount = new Set(rows.map((row) => row.studentId)).size;
    const classValues = [...new Set(rows.map((row) => `${row.className}|${row.section}`))].sort();
    const subjectValues = [...new Set(rows.map((row) => row.subject))].sort();
    const classOptions = classValues.map((value) => {
      const [className, section] = value.split("|");
      return `<option value="${escapeHtml(value)}">${escapeHtml(className)} · ${escapeHtml(section)}</option>`;
    }).join("");
    const subjectOptions = subjectValues.map((subject) =>
      `<option value="${escapeHtml(subject)}">${escapeHtml(subject)}</option>`
    ).join("");
    const attendanceRows = [...rows]
      .sort((left, right) => right.date.localeCompare(left.date) || left.studentName.localeCompare(right.studentName))
      .map((row) => `<tr data-demo-attendance-row
        data-class="${escapeHtml(`${row.className}|${row.section}`)}"
        data-subject="${escapeHtml(row.subject)}"
        data-search="${escapeHtml(`${row.studentName} ${row.studentId} ${row.attendanceId}`.toLowerCase())}">
        <td><span class="student-name">${escapeHtml(row.studentName)}</span><br><span class="student-id">${escapeHtml(row.studentId)}</span></td>
        <td>${escapeHtml(row.className)} · ${escapeHtml(row.section)}</td>
        <td>${escapeHtml(row.subject)}</td>
        <td>${escapeHtml(demoDate(row.date))}</td>
        <td><span class="demo-status status-${row.status.toLowerCase()}">${escapeHtml(row.status)}</span></td>
      </tr>`).join("");

    return `<section class="workspace-heading">
      <p class="eyebrow">TEACHER DEMO WORKSPACE</p>
      <h1>Welcome, Teacher</h1>
      <p class="subheading">Explore attendance insights using the supplied sample dataset.</p>
    </section>
    <section class="demo-summary-grid" aria-label="Sample attendance summary">
      <article class="card summary-record"><span>Attendance records</span><strong>${rows.length}</strong><small>Read-only sample rows</small></article>
      <article class="card summary-record"><span>Students</span><strong>${studentCount}</strong><small>Across the sample classes</small></article>
      <article class="card summary-record"><span>Participation</span><strong>${participation}%</strong><small>Present or late · ${presentCount} present, ${lateCount} late</small></article>
      <article class="card summary-record"><span>Absent</span><strong>${absentCount}</strong><small>Records marked absent</small></article>
    </section>
    <section class="card demo-qr-panel" aria-label="Teacher demo QR generator">
      <div><p class="eyebrow">LIVE CLASS DEMO</p><h2>Show the demo QR</h2>
        <p>Students can scan this sample code in the student demo. It never writes attendance to Supabase.</p>
        <code>${DEMO_QR_PAYLOAD}</code>
      </div>
      <div><div class="session-qr demo-qr" id="demo-teacher-qr" role="img" aria-label="Sample QR code for the local demo"></div>
        <p class="demo-qr-status" id="demo-qr-status" role="status"></p>
      </div>
    </section>
    <section class="workspace-section">
      <div class="section-heading"><div><p class="eyebrow">CLASS ROSTER</p><h2>Attendance records</h2></div></div>
      <article class="card demo-table-card">
        <div class="demo-filters">
          <label class="demo-filter"><span>Class</span><select class="form-control" id="demo-class-filter"><option value="">All classes</option>${classOptions}</select></label>
          <label class="demo-filter"><span>Subject</span><select class="form-control" id="demo-subject-filter"><option value="">All subjects</option>${subjectOptions}</select></label>
          <label class="demo-filter demo-search"><span>Find a student</span><input class="form-control" id="demo-student-search" type="search" autocomplete="off" placeholder="Name or student ID"></label>
        </div>
        <div class="tracker-table-wrap">
          <table class="tracker-table demo-attendance-table">
            <thead><tr><th>Student</th><th>Class</th><th>Subject</th><th>Date</th><th>Status</th></tr></thead>
            <tbody>${attendanceRows}</tbody>
          </table>
        </div>
        <p class="demo-no-results is-hidden" id="demo-no-results">No records match those filters.</p>
      </article>
    </section>
    <section class="workspace-section">
      <div class="section-heading"><div><p class="eyebrow">DEMO APPROVALS</p><h2>Event-related absence requests</h2></div></div>
      <div class="teacher-absence-list">${renderDemoExcuseRequests()}</div>
    </section>
    <aside class="card info-panel demo-readonly-note">
      <h2>Demo environment</h2>
      <p>This sample is read-only. It does not create courses, change attendance, or write student information to Supabase.</p>
    </aside>`;
  }

  function renderStudentDemo(rows) {
    const studentId = rows[0].studentId;
    const studentRecords = rows.filter((row) => row.studentId === studentId);
    const presentCount = studentRecords.filter((row) => row.status === "Present").length;
    const lateCount = studentRecords.filter((row) => row.status === "Late").length;
    const participated = presentCount + lateCount;
    const attendance = studentRecords.length ? Math.round((participated / studentRecords.length) * 100) : null;
    const subjects = [...new Set(studentRecords.map((row) => row.subject))].length;
    const courseOptions = [...new Set(studentRecords.map((row) =>
      `${row.className}|${row.section}|${row.subject}`
    ))].map((value) => {
      const [className, section, subject] = value.split("|");
      return `<option value="${escapeHtml(value)}">${escapeHtml(className)} · ${escapeHtml(section)} · ${escapeHtml(subject)}</option>`;
    }).join("");
    const studentRequests = demoExcuseRequests.filter((request) => request.studentId === studentId);
    const requestItems = studentRequests.length
      ? studentRequests.map((request) => `<li class="absence-request-item">
          <div><strong>${escapeHtml(request.eventName)} · ${escapeHtml(request.subject)}</strong>
            <span>${escapeHtml(demoDate(request.eventDate))} · ${escapeHtml(excuseReasonLabel(request.reason))} · ${escapeHtml(statusLabel(request.status))}</span>
            ${request.attachmentName ? `<span>Supporting document selected: ${escapeHtml(request.attachmentName)} (demo preview only)</span>` : ""}
            ${request.reviewNote ? `<span>Teacher note: ${escapeHtml(request.reviewNote)}</span>` : ""}
          </div>
        </li>`).join("")
      : `<li class="empty-inline">No demo requests yet.</li>`;
    const records = [...studentRecords]
      .sort((left, right) => right.date.localeCompare(left.date))
      .map((row) => `<article class="card demo-student-record">
        <div class="course-record-heading">
          <div><h3>${escapeHtml(row.subject)}</h3><span>${escapeHtml(row.className)} · ${escapeHtml(row.section)}</span></div>
          <span class="demo-status status-${row.status.toLowerCase()}">${escapeHtml(row.status)}</span>
        </div>
        <p class="record-detail">${escapeHtml(demoDate(row.date))}</p>
      </article>`).join("");

    return `<section class="workspace-heading">
      <p class="eyebrow">STUDENT DEMO WORKSPACE</p>
      <h1>Welcome, ${escapeHtml(givenName(studentRecords[0].studentName))}</h1>
      <p class="subheading">A student-only view of sample attendance from the supplied dataset.</p>
    </section>
    <section class="demo-summary-grid" aria-label="Sample student attendance summary">
      <article class="card summary-record"><span>Attendance</span><strong>${attendance === null ? "—" : `${attendance}%`}</strong><small>${participated} attended out of ${studentRecords.length} recorded</small></article>
      <article class="card summary-record"><span>Subjects</span><strong>${subjects}</strong><small>In this sample account</small></article>
      <article class="card summary-record"><span>Student ID</span><strong>${escapeHtml(studentId)}</strong><small>Sample identifier · not a Rollcall account</small></article>
    </section>
    <section class="workspace-section">
      <div class="section-heading"><div><p class="eyebrow">YOUR RECORDS</p><h2>Attendance history</h2></div></div>
      <div class="demo-student-records">${records}</div>
    </section>
    <section class="card demo-scan-panel" aria-labelledby="demo-scan-title">
      <div class="panel-heading">
        <span class="panel-icon timetable-panel-icon" aria-hidden="true">▦</span>
        <div><p class="eyebrow">LOCAL DEMO CHECK-IN</p><h2 id="demo-scan-title">Scan a teacher QR</h2></div>
      </div>
      <p class="panel-description">Use the camera to scan the teacher demo QR. This confirms only that the sample QR was read; it does not create an attendance record.</p>
      <div class="scanner-panel demo-scanner-panel">
        <div class="scanner-placeholder" id="demo-scanner-placeholder"><span class="scan-icon" aria-hidden="true">▦</span><p>Camera is off</p><span>Allow camera access to scan the sample code.</span></div>
        <video id="demo-scanner-video" class="is-hidden" playsinline muted aria-label="Demo QR camera preview"></video>
      </div>
      <div class="scanner-actions">
        <button class="button button-secondary" type="button" data-action="start-demo-scan">Scan QR code</button>
        <button class="text-button is-hidden" type="button" data-action="stop-demo-scan">Stop camera</button>
      </div>
      <p class="inline-message" id="demo-scan-status" role="status" aria-live="polite">${demoCheckInRecorded ? "Demo QR scanned. No real attendance was recorded." : ""}</p>
      <form id="demo-manual-scan-form" class="demo-manual-scan">
        <label class="field-label" for="demo-qr-code">Or enter the sample code</label>
        <div class="code-row"><input class="form-control" id="demo-qr-code" name="code" autocomplete="off" placeholder="Sample code" required>
          <button class="button button-primary" type="submit">Check demo code</button></div>
      </form>
      <p class="form-hint">Real secure attendance scanning is available in the Rollcall mobile app using an approved device.</p>
    </section>
    <section class="card absence-request-panel" aria-labelledby="demo-excuse-title">
      <div class="panel-heading">
        <span class="panel-icon absence-request-icon" aria-hidden="true">✉</span>
        <div><p class="eyebrow">DEMO APPROVALS</p><h2 id="demo-excuse-title">Request an excused absence</h2></div>
      </div>
      <form id="demo-excuse-request-form" class="workspace-form excuse-request-form">
        <label class="field-label" for="demo-excuse-course">Course</label>
        <select class="form-control" id="demo-excuse-course" name="course" required>${courseOptions}</select>
        <label class="field-label" for="demo-excuse-date">Event or class date</label>
        <input class="form-control" id="demo-excuse-date" name="event_date" type="date" required>
        <label class="field-label" for="demo-excuse-name">Event or activity</label>
        <input class="form-control" id="demo-excuse-name" name="event_name" maxlength="120" required>
        <label class="field-label" for="demo-excuse-reason">Reason</label>
        <select class="form-control" id="demo-excuse-reason" name="reason" required>
          <option value="college_event">College event</option>
          <option value="workshop">Workshop or hackathon</option>
          <option value="medical">Medical</option>
          <option value="other">Other approved activity</option>
        </select>
        <label class="field-label" for="demo-excuse-details">Details (optional)</label>
        <textarea class="form-control" id="demo-excuse-details" name="details" maxlength="1000" rows="3"></textarea>
        <label class="field-label" for="demo-excuse-document">Supporting letter or certificate (demo preview only)</label>
        <input class="form-control" id="demo-excuse-document" name="document" type="file" accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png">
        <p class="form-hint">Read-only sample attendance is unchanged. Demo requests and selected filenames stay in memory and disappear when this page reloads; no file is uploaded.</p>
        <button class="button button-primary" type="submit">Submit demo request</button>
      </form>
      <div class="student-absence-requests"><h3>Your requests</h3><ul class="absence-request-list">${requestItems}</ul></div>
    </section>
    <aside class="card info-panel demo-readonly-note">
      <h2>Demo environment</h2>
      <p>This sample student sees only their own rows. Demo data is read-only and is not saved to Supabase.</p>
    </aside>`;
  }

  function renderDemoExcuseRequests() {
    if (!demoExcuseRequests.length) return `<p class="absence-empty">No demo requests to review.</p>`;
    return demoExcuseRequests.map((request) => `<article class="absence-review-card" data-demo-request="${escapeHtml(request.id)}">
      <div class="absence-review-top">
        <div><strong>${escapeHtml(request.eventName)} · ${escapeHtml(request.subject)}</strong>
          <span>${escapeHtml(request.studentName)} · ${escapeHtml(demoDate(request.eventDate))}</span>
          <span>${escapeHtml(excuseReasonLabel(request.reason))} · ${escapeHtml(statusLabel(request.status))}</span>
        </div>
      </div>
      ${request.details ? `<p>${escapeHtml(request.details)}</p>` : ""}
      ${request.attachmentName ? `<p>Selected document: ${escapeHtml(request.attachmentName)} (demo only; not uploaded)</p>` : ""}
      ${request.status === "pending" ? `<div class="absence-review-actions">
        <button class="button absence-approve" type="button" data-action="review-demo-excuse-request" data-request-id="${escapeHtml(request.id)}" data-decision="approved">Approve demo request</button>
        <button class="button absence-decline" type="button" data-action="review-demo-excuse-request" data-request-id="${escapeHtml(request.id)}" data-decision="denied">Decline</button>
      </div>` : `<p>${request.reviewNote ? `Teacher note: ${escapeHtml(request.reviewNote)}` : "Demo request reviewed."}</p>`}
    </article>`).join("");
  }

  function applyTeacherDemoFilters() {
    const classFilter = $("#demo-class-filter");
    const subjectFilter = $("#demo-subject-filter");
    const search = $("#demo-student-search");
    if (!classFilter || !subjectFilter || !search) return;
    const classValue = classFilter.value;
    const subjectValue = subjectFilter.value;
    const query = search.value.trim().toLowerCase();
    let visibleCount = 0;
    document.querySelectorAll("[data-demo-attendance-row]").forEach((row) => {
      const visible = (!classValue || row.dataset.class === classValue) &&
        (!subjectValue || row.dataset.subject === subjectValue) &&
        (!query || row.dataset.search.includes(query));
      row.classList.toggle("is-hidden", !visible);
      if (visible) visibleCount += 1;
    });
    $("#demo-no-results").classList.toggle("is-hidden", visibleCount > 0);
  }

  async function refreshDemoWorkspace() {
    const role = activeDemoRole;
    if (!role) return;
    try {
      const rows = await fetchDemoAttendance();
      if (activeDemoRole === role) {
        demoAttendanceRows = rows;
        renderDemoWorkspace();
      }
    } catch (error) {
      console.error("Could not refresh the Rollcall demo workspace.", error);
      showWorkspaceMessage(error instanceof Error ? error.message : "Could not refresh the demo.", "error");
    }
  }

  async function loadWorkspace(session = activeSession) {
    if (!supabaseClient || !session) return false;
    const requestId = ++workspaceRequest;
    if (liveTokenTimer) window.clearInterval(liveTokenTimer);
    liveTokenTimer = null;
    liveSessions = [];
    showWorkspaceMessage("", "");
    $("#app-main").innerHTML = `<div class="workspace-loading" role="status">Loading your workspace…</div>`;

    try {
      const { data: profile, error: profileError } = await supabaseClient
        .from("profiles")
        .select("id, display_name, role")
        .eq("id", session.user.id)
        .single();
      if (profileError) throw profileError;
      if (!profile || !["student", "teacher", "admin"].includes(profile.role)) {
        throw new Error("Your Rollcall profile is missing or has an unsupported role. Contact your administrator.");
      }

      $("#profile-name").textContent = profile.display_name.trim() || session.user.email || "Rollcall user";
      $("#profile-role").textContent = roleLabel(profile.role);

      if (profile.role === "student") {
        const [courseRows, enrollmentRows, sessionRows, attendanceRows, excuseRows] = await Promise.all([
          rows(supabaseClient.from("courses").select("id, name, code").order("name")),
          rows(supabaseClient.from("enrollments").select("course_id").eq("student_id", session.user.id)),
          rows(supabaseClient.from("class_sessions").select("id, course_id, is_open, started_at, closed_at").order("started_at", { ascending: false })),
          rows(supabaseClient.from("attendance").select("course_id, session_id, checked_in_at").eq("student_id", session.user.id)),
          rows(supabaseClient.from("attendance_excuse_requests")
            .select("id, course_id, event_date, event_name, reason, details, attachment_path, status, review_note, created_at, reviewed_at")
            .eq("student_id", session.user.id).order("created_at", { ascending: false }))
        ]);
        if (requestId !== workspaceRequest || activeSession?.user.id !== session.user.id) return false;
        const enrolledCourseIds = new Set(enrollmentRows.map((enrollment) => enrollment.course_id));
        const courses = courseRows.filter((course) => enrolledCourseIds.has(course.id));
        const courseIds = new Set(courses.map((course) => course.id));
        const visibleSessions = sessionRows.filter((item) => courseIds.has(item.course_id));
        const visibleAttendance = attendanceRows.filter((item) => courseIds.has(item.course_id));
        const visibleExcuseRequests = excuseRows.filter((request) => courseIds.has(request.course_id));
        $("#app-main").innerHTML = renderStudent(profile, session.user, courses, visibleSessions, visibleAttendance, visibleExcuseRequests);
        return true;
      }

      const courseRows = await rows(supabaseClient.from("courses").select("id, name, code, teacher_id").order("name"));
      const courses = courseRows.filter((course) => course.teacher_id === session.user.id);
      const courseIds = courses.map((course) => course.id);
      let sessions = [];
      let enrollments = [];
      let attendance = [];
      let devices = [];
      let excuseRequests = [];
      let studentProfiles = [];
      if (courseIds.length) {
        [sessions, enrollments, attendance, devices, excuseRequests] = await Promise.all([
          rows(supabaseClient.from("class_sessions").select("id, course_id, is_open, started_at, closed_at").in("course_id", courseIds).order("started_at", { ascending: false })),
          rows(supabaseClient.from("enrollments").select("course_id, student_id").in("course_id", courseIds)),
          rows(supabaseClient.from("attendance").select("session_id, course_id, student_id, checked_in_at").in("course_id", courseIds)),
          rows(supabaseClient.from("student_devices").select("id, student_id, risk_flag").eq("status", "pending")),
          rows(supabaseClient.from("attendance_excuse_requests")
            .select("id, student_id, course_id, event_date, event_name, reason, details, attachment_path, status, review_note, created_at, reviewed_at")
            .in("course_id", courseIds).order("created_at", { ascending: false }))
        ]);
        const studentIds = [...new Set(excuseRequests.map((request) => request.student_id))];
        if (studentIds.length) {
          studentProfiles = await rows(supabaseClient.from("profiles")
            .select("id, display_name").in("id", studentIds));
        }
      }
      if (requestId !== workspaceRequest || activeSession?.user.id !== session.user.id) return false;
      liveSessions = sessions.filter((item) => item.is_open);
      $("#app-main").innerHTML = renderTeacher(profile, courses, sessions, enrollments, attendance, devices, excuseRequests, studentProfiles);
      if (liveSessions.length) startLiveTokenUpdates();
      return true;
    } catch (error) {
      if (requestId !== workspaceRequest) return false;
      console.error("Could not load the Rollcall workspace.", error);
      $("#app-main").innerHTML = `<div class="card empty-state error-state">
        <h2>Could not load your workspace</h2>
        <p>${escapeHtml(error instanceof Error ? error.message : "Something went wrong. Please try again.")}</p>
        <button class="button button-secondary" id="retry-workspace" type="button">Try again</button>
      </div>`;
      return false;
    }
  }

  async function refreshLiveTokens() {
    if (tokenRefreshInProgress || !liveSessions.length || !activeSession) return;
    tokenRefreshInProgress = true;
    try {
      if (typeof window.QRCode !== "function") {
        throw new Error("The QR renderer did not load. Refresh the page and try again.");
      }
      for (const session of liveSessions) {
        const container = Array.from(document.querySelectorAll("[data-session-qr]"))
          .find((item) => item.dataset.sessionQr === session.id);
        if (!container) continue;
        const { data, error } = await supabaseClient.functions.invoke("rollcall", {
          body: { action: "get-token", session_id: session.id }
        });
        if (error) throw new Error(error.message || "Could not refresh a class QR code.");
        if (!data || !data.qr_payload) throw new Error("The Rollcall service returned an invalid QR code.");
        if (!container.isConnected) continue;
        container.replaceChildren();
        new window.QRCode(container, {
          text: data.qr_payload,
          width: 190,
          height: 190,
          colorDark: "#29362f",
          colorLight: "#fffdf8",
          correctLevel: window.QRCode.CorrectLevel.M
        });
        const status = container.closest(".live-session").querySelector("[data-token-status]");
        if (status) status.textContent = "Live QR refreshes automatically. Scan with an approved Rollcall mobile device.";
      }
    } catch (error) {
      console.error("Could not refresh a live class QR code.", error);
      showWorkspaceMessage(error instanceof Error ? error.message : "Could not refresh a class QR code.", "error");
    } finally {
      tokenRefreshInProgress = false;
    }
  }

  function startLiveTokenUpdates() {
    if (liveTokenTimer) window.clearInterval(liveTokenTimer);
    void refreshLiveTokens();
    liveTokenTimer = window.setInterval(() => { void refreshLiveTokens(); }, 2500);
  }

  async function runAction(button, action, values, successMessage) {
    button.disabled = true;
    const originalText = button.textContent;
    button.textContent = "Working…";
    showWorkspaceMessage("", "");
    try {
      await rollcallAction(action, values);
      const reloaded = await loadWorkspace(activeSession);
      if (reloaded) showWorkspaceMessage(successMessage, "success");
    } catch (error) {
      console.error(`Rollcall action failed: ${action}.`, error);
      showWorkspaceMessage(error instanceof Error ? error.message : "The request could not be completed.", "error");
    } finally {
      if (button.isConnected) {
        button.disabled = false;
        button.textContent = originalText;
      }
    }
  }

  function excuseDocumentInfo(file) {
    if (!file) return null;
    if (file.size > MAX_EXCUSE_DOCUMENT_BYTES) throw new Error("The document must be 5 MB or smaller.");
    const extension = file.name.split(".").pop().toLowerCase();
    const extensionTypes = {
      pdf: ["application/pdf", "pdf"],
      jpg: ["image/jpeg", "jpg"],
      jpeg: ["image/jpeg", "jpeg"],
      png: ["image/png", "png"]
    };
    const type = EXCUSE_DOCUMENT_TYPES.get(file.type) ? [file.type, EXCUSE_DOCUMENT_TYPES.get(file.type)] : extensionTypes[extension];
    if (!type) throw new Error("Choose a PDF, JPG, or PNG supporting document.");
    return { mimeType: type[0], extension: type[1] };
  }

  async function uploadExcuseDocument(requestId, file) {
    const fileInfo = excuseDocumentInfo(file);
    if (!fileInfo || !activeSession) throw new Error("Sign in again before uploading the document.");
    const filePath = `${activeSession.user.id}/${requestId}.${fileInfo.extension}`;
    const bucket = supabaseClient.storage.from(EXCUSE_DOCUMENT_BUCKET);
    const uploadOptions = { contentType: fileInfo.mimeType, upsert: false };
    const { error: uploadError } = await bucket.upload(filePath, file, uploadOptions);
    if (uploadError) {
      const { data: existingFile, error: lookupError } = await bucket.download(filePath);
      if (lookupError || !existingFile) throw uploadError;
      const { data: linkedRequest, error: requestError } = await supabaseClient
        .from("attendance_excuse_requests").select("attachment_path").eq("id", requestId).single();
      if (requestError) throw requestError;
      if (linkedRequest.attachment_path === filePath) return;
      const { error: removeError } = await bucket.remove([filePath]);
      if (removeError) throw removeError;
      const { error: retryError } = await bucket.upload(filePath, file, uploadOptions);
      if (retryError) throw retryError;
    }
    await rollcallAction("attach-excuse-document", {
      request_id: requestId,
      attachment_path: filePath
    });
  }

  async function submitExcuseRequest(form, button) {
    const file = form.querySelector('input[name="document"]').files[0] || null;
    let fileInfo;
    try {
      fileInfo = excuseDocumentInfo(file);
    } catch (error) {
      showWorkspaceMessage(error instanceof Error ? error.message : "The selected file is invalid.", "error");
      return;
    }
    const originalText = button.textContent;
    const values = Object.fromEntries(new FormData(form).entries());
    delete values.document;
    button.disabled = true;
    button.textContent = "Submitting…";
    showWorkspaceMessage("", "");
    let requestId = null;
    try {
      const result = await rollcallAction("create-excuse-request", values);
      requestId = result.request.id;
      if (file && fileInfo) await uploadExcuseDocument(requestId, file);
      const reloaded = await loadWorkspace(activeSession);
      if (reloaded) {
        showWorkspaceMessage(file ? "Request submitted with its supporting document." : "Your request was sent to the course teacher.", "success");
      }
    } catch (error) {
      if (requestId) {
        await loadWorkspace(activeSession);
        const message = file
          ? "Your request is pending, but the document upload did not finish. Use the upload option under Your requests to retry."
          : "Your request was submitted, but the workspace could not refresh.";
        showWorkspaceMessage(message, "error");
      } else {
        showWorkspaceMessage(error instanceof Error ? error.message : "The request could not be submitted.", "error");
      }
    } finally {
      if (button.isConnected) {
        button.disabled = false;
        button.textContent = originalText;
      }
    }
  }

  async function submitExcuseDocument(form, button) {
    const file = form.querySelector('input[name="document"]').files[0] || null;
    const requestId = form.querySelector('input[name="request_id"]').value;
    if (!file) {
      showWorkspaceMessage("Choose a supporting document before uploading.", "error");
      return;
    }
    try {
      excuseDocumentInfo(file);
    } catch (error) {
      showWorkspaceMessage(error instanceof Error ? error.message : "The selected file is invalid.", "error");
      return;
    }
    button.disabled = true;
    try {
      await uploadExcuseDocument(requestId, file);
      const reloaded = await loadWorkspace(activeSession);
      if (reloaded) showWorkspaceMessage("Supporting document uploaded securely.", "success");
    } catch (error) {
      console.error("Could not upload an excuse document.", error);
      showWorkspaceMessage(error instanceof Error ? error.message : "The document upload failed.", "error");
    } finally {
      if (button.isConnected) button.disabled = false;
    }
  }

  async function handleWorkspaceSubmit(event) {
    const form = event.target;
    if (!(form instanceof HTMLFormElement)) return;
    if (form.id === "demo-manual-scan-form") {
      event.preventDefault();
      recordDemoScan(form.querySelector('[name="code"]').value.trim());
      return;
    }
    if (form.classList.contains("attach-excuse-document-form")) {
      event.preventDefault();
      await submitExcuseDocument(form, form.querySelector('button[type="submit"]'));
      return;
    }
    if (form.id !== "create-course-form" && form.id !== "enroll-student-form"
      && form.id !== "create-excuse-request-form" && form.id !== "demo-excuse-request-form") return;
    event.preventDefault();
    const button = form.querySelector('button[type="submit"]');
    const values = Object.fromEntries(new FormData(form).entries());
    if (form.id === "create-course-form") {
      await runAction(button, "create-course", values, "Course created.");
    } else if (form.id === "enroll-student-form") {
      await runAction(button, "enroll-student", values, "Student enrolled.");
    } else if (form.id === "create-excuse-request-form") {
      await submitExcuseRequest(form, button);
    } else {
      const file = form.querySelector('input[name="document"]').files[0] || null;
      try {
        excuseDocumentInfo(file);
      } catch (error) {
        showWorkspaceMessage(error instanceof Error ? error.message : "The selected file is invalid.", "error");
        return;
      }
      const [className, section, subject] = String(values.course).split("|");
      demoExcuseRequests.push({
        id: crypto.randomUUID(),
        studentId: demoAttendanceRows[0].studentId,
        studentName: demoAttendanceRows[0].studentName,
        className,
        section,
        subject,
        eventDate: String(values.event_date),
        eventName: String(values.event_name).trim(),
        reason: String(values.reason),
        details: String(values.details).trim(),
        attachmentName: file ? file.name : "",
        status: "pending",
        reviewNote: ""
      });
      renderDemoWorkspace();
      showWorkspaceMessage("Demo request submitted. Open the teacher demo to review it.", "success");
    }
  }

  async function handleWorkspaceClick(event) {
    const button = event.target.closest("button");
    if (!button) return;
    if (button.id === "refresh-workspace" || button.id === "retry-workspace") {
      if (activeDemoRole) await refreshDemoWorkspace();
      else await loadWorkspace(activeSession);
      return;
    }
    if (button.dataset.action === "copy-id") {
      try {
        await navigator.clipboard.writeText(activeSession.user.id);
        showWorkspaceMessage("Your Rollcall ID was copied.", "success");
      } catch (error) {
        console.error("Could not copy the Rollcall ID.", error);
        showWorkspaceMessage("Copy is unavailable. Select and copy the ID shown above.", "error");
      }
      return;
    }
    if (button.dataset.action === "download-excuse-document") {
      button.disabled = true;
      try {
        const { data, error } = await supabaseClient.storage
          .from(EXCUSE_DOCUMENT_BUCKET)
          .createSignedUrl(button.dataset.filePath, 60, { download: true });
        if (error) throw error;
        const link = document.createElement("a");
        link.href = data.signedUrl;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        link.textContent = "Open secure document link (expires in 60 seconds)";
        button.replaceWith(link);
      } catch (error) {
        console.error("Could not create a supporting document link.", error);
        showWorkspaceMessage(error instanceof Error ? error.message : "The supporting document could not be opened.", "error");
        button.disabled = false;
      }
      return;
    }
    if (button.dataset.action === "start-session") {
      await runAction(button, "start-session", { course_id: button.dataset.courseId }, "Class session started.");
    } else if (button.dataset.action === "close-session") {
      await runAction(button, "close-session", { session_id: button.dataset.sessionId }, "Class session closed.");
    } else if (button.dataset.action === "start-demo-scan") {
      await startDemoScanner();
    } else if (button.dataset.action === "stop-demo-scan") {
      stopDemoScanner();
    } else if (button.dataset.action === "approve-device") {
      await runAction(button, "approve-device", { device_id: button.dataset.deviceId }, "Student device approved.");
    } else if (button.dataset.action === "review-excuse-request") {
      const requestCard = button.closest("[data-excuse-request]");
      const reviewNote = requestCard.querySelector(".excuse-review-note")?.value.trim() || "";
      const decision = button.dataset.decision;
      const message = decision === "approved" ? "Request approved as excused." : "Request declined.";
      await runAction(button, "review-excuse-request", {
        request_id: button.dataset.requestId,
        decision,
        review_note: reviewNote
      }, message);
    } else if (button.dataset.action === "review-demo-excuse-request") {
      const request = demoExcuseRequests.find((item) => item.id === button.dataset.requestId);
      if (!request || request.status !== "pending") {
        showWorkspaceMessage("This demo request is no longer pending.", "error");
        return;
      }
      request.status = button.dataset.decision;
      renderDemoWorkspace();
      showWorkspaceMessage(request.status === "approved"
        ? "Demo request approved; no attendance record was created."
        : "Demo request declined.", "success");
    }
  }

  async function submitAuthForm(event) {
    event.preventDefault();
    if (!supabaseClient) {
      showAuthMessage("Authentication is unavailable because the Supabase client did not load. Check your connection and refresh.", "error");
      return;
    }

    const button = $("#auth-submit");
    const email = $("#auth-email").value.trim();
    const password = $("#auth-password").value;
    const name = $("#auth-name").value.trim();
    const requestedRole = $("#auth-role").value;
    if (!["student", "teacher"].includes(requestedRole) || (authMode === "sign-up" && !name)) {
      showAuthMessage("Enter your name and choose Student or Teacher to continue.", "error");
      return;
    }
    button.disabled = true;
    button.textContent = authMode === "sign-up" ? "Creating account…" : "Signing in…";
    showAuthMessage("", "");
    try {
      const result = authMode === "sign-up"
        ? await supabaseClient.auth.signUp({
          email,
          password,
          options: {
            data: { full_name: name, requested_role: requestedRole },
            emailRedirectTo: window.location.origin
          }
        })
        : await supabaseClient.auth.signInWithPassword({ email, password });
      if (result.error) throw result.error;
      if (authMode === "sign-up" && !result.data.session) {
        const teacherNotice = requestedRole === "teacher"
          ? " Teacher access remains student-scoped until an administrator approves it; sign in as Student until then."
          : "";
        showAuthMessage(`Check your inbox for the confirmation email. Confirm your email, then sign in.${teacherNotice}`, "success");
      } else if (result.data.session) {
        if (authMode === "sign-in") {
          const { data: profile, error: profileError } = await supabaseClient
            .from("profiles")
            .select("role")
            .eq("id", result.data.session.user.id)
            .single();
          if (profileError) {
            const { error: signOutError } = await supabaseClient.auth.signOut();
            if (signOutError) console.error("Could not clear the session after a profile lookup failure.", signOutError);
            throw profileError;
          }
          const roleMatches = requestedRole === "teacher"
            ? profile.role === "teacher" || profile.role === "admin"
            : profile.role === "student";
          if (!roleMatches) {
            const { error: signOutError } = await supabaseClient.auth.signOut();
            if (signOutError) console.error("Could not clear the session after an account type mismatch.", signOutError);
            throw new Error(`This account is registered as ${roleLabel(profile.role).toLowerCase()}. Choose that account type and sign in again.`);
          }
        }
        await enterWorkspace(result.data.session);
        if (authMode === "sign-up" && requestedRole === "teacher") {
          showWorkspaceMessage("Teacher access is pending administrator approval. Until approved, choose Student when signing in.", "");
        }
      }
    } catch (error) {
      console.error("Could not authenticate with Supabase.", error);
      showAuthMessage(error instanceof Error ? error.message : "Authentication failed. Please try again.", "error");
    } finally {
      button.disabled = false;
      button.textContent = authMode === "sign-up" ? "Create account" : "Sign in";
    }
  }

  async function signOut() {
    if (activeDemoRole) {
      showSignedOut("You have exited the demo.");
      return;
    }
    const button = $("#account-signout");
    button.disabled = true;
    try {
      const { error } = await supabaseClient.auth.signOut();
      if (error) throw error;
      showSignedOut("You have been signed out.");
    } catch (error) {
      console.error("Could not sign out of Supabase.", error);
      showWorkspaceMessage(error instanceof Error ? error.message : "Could not sign out. Please try again.", "error");
      button.disabled = false;
    }
  }

  function initializeAuth() {
    $("#auth-form").addEventListener("submit", submitAuthForm);
    $("#auth-role").addEventListener("change", updateAuthRoleNote);
    $("#auth-mode-toggle").addEventListener("click", () => {
      authMode = authMode === "sign-in" ? "sign-up" : "sign-in";
      setAuthMode();
    });
    document.querySelectorAll("[data-demo-role]").forEach((button) => {
      button.addEventListener("click", async () => {
        const role = button.dataset.demoRole;
        if (demoEntryInProgress || (role !== "teacher" && role !== "student")) return;
        demoEntryInProgress = true;
        const demoButtons = Array.from(document.querySelectorAll("[data-demo-role]"));
        demoButtons.forEach((demoButton) => {
          demoButton.disabled = true;
          demoButton.setAttribute("aria-busy", "true");
        });
        showAuthMessage("Loading the demo workspace…", "");
        try {
          activateDemo(role, await fetchDemoAttendance());
        } catch (error) {
          console.error("Could not open the Rollcall demo workspace.", error);
          showAuthMessage(error instanceof Error ? error.message : "Could not open the demo. Please try again.", "error");
        } finally {
          demoEntryInProgress = false;
          demoButtons.forEach((demoButton) => {
            demoButton.disabled = false;
            demoButton.removeAttribute("aria-busy");
          });
        }
      });
    });
    $("#app-main").addEventListener("submit", handleWorkspaceSubmit);
    $("#app-main").addEventListener("click", (event) => { void handleWorkspaceClick(event); });
    $("#app-main").addEventListener("input", (event) => {
      if (event.target.matches("#demo-student-search")) applyTeacherDemoFilters();
    });
    $("#app-main").addEventListener("change", (event) => {
      if (event.target.matches("#demo-class-filter, #demo-subject-filter")) applyTeacherDemoFilters();
    });
    $("#refresh-workspace").addEventListener("click", () => {
      if (activeDemoRole) void refreshDemoWorkspace();
      else void loadWorkspace(activeSession);
    });
    $("#account-signout").addEventListener("click", signOut);

    if (!supabaseClient) {
      showAuthMessage("Authentication is unavailable because the Supabase client did not load. Check your connection and refresh.", "error");
      return;
    }

    supabaseClient.auth.onAuthStateChange((event, session) => {
      if (session) {
        const changedUser = activeSession?.user.id !== session.user.id;
        activeSession = session;
        if (event === "SIGNED_IN" && changedUser) {
          window.setTimeout(() => { void enterWorkspace(session); }, 0);
        }
      } else if (event === "SIGNED_OUT") {
        showSignedOut();
      }
    });

    supabaseClient.auth.getSession()
      .then(async ({ data, error }) => {
        if (error) throw error;
        if (data.session) await enterWorkspace(data.session);
        else showSignedOut();
      })
      .catch((error) => {
        console.error("Could not restore the Supabase session.", error);
        showSignedOut();
        showAuthMessage(error instanceof Error ? error.message : "Could not restore your session. Please try again.", "error");
      });
  }

  initializeAuth();
})();
