create table public.attendance_excuse_requests (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.profiles (id) on delete cascade,
  course_id uuid not null references public.courses (id) on delete cascade,
  event_date date not null,
  event_name text not null check (char_length(btrim(event_name)) between 2 and 120),
  reason text not null check (reason in ('college_event', 'workshop', 'medical', 'other')),
  details text not null default '' check (char_length(details) <= 1000),
  attachment_path text unique,
  status text not null default 'pending' check (status in ('pending', 'approved', 'denied')),
  review_note text not null default '' check (char_length(review_note) <= 500),
  reviewed_by uuid references public.profiles (id),
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  constraint attendance_excuse_review_state check (
    (status = 'pending' and reviewed_by is null and reviewed_at is null)
    or (status <> 'pending' and reviewed_by is not null and reviewed_at is not null)
  )
);

create index attendance_excuse_student_created_idx
  on public.attendance_excuse_requests (student_id, created_at desc);
create index attendance_excuse_course_created_idx
  on public.attendance_excuse_requests (course_id, created_at desc);
create unique index attendance_excuse_pending_unique
  on public.attendance_excuse_requests (student_id, course_id, event_date)
  where status = 'pending';

alter table public.attendance_excuse_requests enable row level security;
revoke all on public.attendance_excuse_requests from anon, authenticated;
grant select on public.attendance_excuse_requests to authenticated;

create policy "Students and course teachers can read excuse requests"
  on public.attendance_excuse_requests for select to authenticated
  using (
    student_id = (select auth.uid())
    or private.is_course_teacher(course_id)
  );

create policy "Teachers can read names of enrolled students"
  on public.profiles for select to authenticated
  using (private.is_teacher_of_student(id));

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'attendance-excuse-documents',
  'attendance-excuse-documents',
  false,
  5242880,
  array['application/pdf', 'image/jpeg', 'image/png']
)
on conflict (id) do update
  set public = false,
      file_size_limit = 5242880,
      allowed_mime_types = array['application/pdf', 'image/jpeg', 'image/png'];

create policy "Students upload documents for their pending excuse requests"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'attendance-excuse-documents'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and storage.filename(name) ~* '^[0-9a-f-]{36}\.(pdf|jpg|jpeg|png)$'
    and exists (
      select 1
      from public.attendance_excuse_requests request
      where request.id::text = split_part(storage.filename(name), '.', 1)
        and request.student_id = (select auth.uid())
        and request.status = 'pending'
        and request.attachment_path is null
    )
  );

create policy "Students and course teachers can read excuse documents"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'attendance-excuse-documents'
    and (
      (storage.foldername(name))[1] = (select auth.uid())::text
      or exists (
        select 1
        from public.attendance_excuse_requests request
        where request.attachment_path = storage.objects.name
          and private.is_course_teacher(request.course_id)
      )
    )
  );

create policy "Students can remove unlinked excuse documents"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'attendance-excuse-documents'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and exists (
      select 1
      from public.attendance_excuse_requests request
      where request.id::text = split_part(storage.filename(name), '.', 1)
        and request.student_id = (select auth.uid())
        and request.status = 'pending'
        and request.attachment_path is null
    )
  );
