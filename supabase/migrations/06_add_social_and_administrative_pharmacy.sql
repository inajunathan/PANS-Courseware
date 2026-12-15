-- ============================================================================
-- PANS Courseware Hub: Supabase Migration 06
-- Title: Add Social and Administrative Pharmacy department and course seed
-- ============================================================================

-- 1. Insert SAP 401 Course into public.courses
INSERT INTO public.courses (id, course_code, course_title, department, pdf_storage_url)
VALUES (
    '11111111-1111-1111-1111-111111111107',
    'SAP401',
    'Social & Administrative Pharmacy: Health Systems & Pharmacoeconomics',
    'Department of Social & Administrative Pharmacy',
    'https://raw.githubusercontent.com/mozilla/pdf.js/master/web/compressed.tracemonkey-pldi-09.pdf'
)
ON CONFLICT (course_code) DO UPDATE
SET course_title = EXCLUDED.course_title,
    department = EXCLUDED.department,
    pdf_storage_url = EXCLUDED.pdf_storage_url;

-- 2. Insert SAP 401 Past Question into public.past_questions
INSERT INTO public.past_questions (
    id,
    course_id,
    course_code,
    course_title,
    academic_year,
    department,
    pdf_storage_url,
    exam_type,
    semester,
    has_verified_solutions,
    total_pages,
    file_size,
    examiners,
    download_count
) VALUES (
    '0263cf98-7fc3-4903-aa50-7e43af328807',
    '11111111-1111-1111-1111-111111111107',
    'SAP 401',
    'Social and Administrative Pharmacy: Health Systems & Pharmacoeconomics',
    '2024/2025',
    'Department of Social & Administrative Pharmacy',
    'https://raw.githubusercontent.com/mozilla/pdf.js/master/web/compressed.tracemonkey-pldi-09.pdf',
    'First Semester Examination',
    'First',
    true,
    7,
    '2.1 MB',
    'Dr. C. N. Eze & Dr. T. A. Bello',
    1180
)
ON CONFLICT (id) DO UPDATE
SET course_title = EXCLUDED.course_title,
    department = EXCLUDED.department,
    pdf_storage_url = EXCLUDED.pdf_storage_url;
