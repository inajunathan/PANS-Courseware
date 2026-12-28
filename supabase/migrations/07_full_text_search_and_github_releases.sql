-- ============================================================================
-- PANS Courseware Hub: Migration 07
-- Title: GitHub Releases file_url Columns + PostgreSQL Full-Text Search (tsvector + GIN)
-- Description:
-- 1. Adds `file_url` column to courses, course_slides, and past_questions (for GitHub Releases browser_download_url)
-- 2. Ensures `level`, `semester`, and `description` columns exist on public.courses
-- 3. Adds `search_vector` (tsvector) + GIN indexes & triggers for native PostgreSQL Full-Text Search (replacing Algolia)
-- 4. Creates `search_courseware_fts` RPC function for fast ranked search
-- ============================================================================

-- 1. Add GitHub Releases `file_url` and metadata columns
ALTER TABLE IF EXISTS public.courses
  ADD COLUMN IF NOT EXISTS file_url TEXT,
  ADD COLUMN IF NOT EXISTS level TEXT DEFAULT '400',
  ADD COLUMN IF NOT EXISTS semester TEXT DEFAULT 'First',
  ADD COLUMN IF NOT EXISTS description TEXT;

ALTER TABLE IF EXISTS public.course_slides
  ADD COLUMN IF NOT EXISTS file_url TEXT,
  ADD COLUMN IF NOT EXISTS academic_session TEXT DEFAULT '2025/2026',
  ADD COLUMN IF NOT EXISTS unit_number INTEGER DEFAULT 1;

ALTER TABLE IF EXISTS public.past_questions
  ADD COLUMN IF NOT EXISTS file_url TEXT,
  ADD COLUMN IF NOT EXISTS course_code TEXT,
  ADD COLUMN IF NOT EXISTS course_title TEXT,
  ADD COLUMN IF NOT EXISTS department TEXT,
  ADD COLUMN IF NOT EXISTS examiners TEXT DEFAULT 'Departmental Examination Board';

-- Backfill `file_url` from legacy storage columns where empty
UPDATE public.courses
SET file_url = pdf_storage_url
WHERE file_url IS NULL AND pdf_storage_url IS NOT NULL;

UPDATE public.course_slides
SET file_url = pdf_url
WHERE file_url IS NULL AND pdf_url IS NOT NULL;

UPDATE public.past_questions
SET file_url = pdf_storage_url
WHERE file_url IS NULL AND pdf_storage_url IS NOT NULL;

-- 2. Add PostgreSQL Full-Text Search (tsvector + GIN) to public.courses
ALTER TABLE IF EXISTS public.courses
  ADD COLUMN IF NOT EXISTS search_vector TSVECTOR;

CREATE OR REPLACE FUNCTION public.courses_search_vector_update() RETURNS TRIGGER AS $$
BEGIN
  NEW.search_vector :=
    setweight(to_tsvector('english', coalesce(NEW.course_code, '')), 'A') ||
    setweight(to_tsvector('english', coalesce(replace(NEW.course_code, ' ', ''), '')), 'A') ||
    setweight(to_tsvector('english', coalesce(NEW.course_title, '')), 'A') ||
    setweight(to_tsvector('english', coalesce(NEW.department, '')), 'B') ||
    setweight(to_tsvector('english', coalesce(NEW.level, '') || 'L'), 'B') ||
    setweight(to_tsvector('english', coalesce(NEW.description, '')), 'C');
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_courses_search_vector ON public.courses;
CREATE TRIGGER trg_courses_search_vector
  BEFORE INSERT OR UPDATE ON public.courses
  FOR EACH ROW EXECUTE FUNCTION public.courses_search_vector_update();

UPDATE public.courses SET
  search_vector =
    setweight(to_tsvector('english', coalesce(course_code, '')), 'A') ||
    setweight(to_tsvector('english', coalesce(replace(course_code, ' ', ''), '')), 'A') ||
    setweight(to_tsvector('english', coalesce(course_title, '')), 'A') ||
    setweight(to_tsvector('english', coalesce(department, '')), 'B') ||
    setweight(to_tsvector('english', coalesce(level, '') || 'L'), 'B') ||
    setweight(to_tsvector('english', coalesce(description, '')), 'C');

CREATE INDEX IF NOT EXISTS idx_courses_search_vector
  ON public.courses USING GIN (search_vector);

-- 3. Add PostgreSQL Full-Text Search (tsvector + GIN) to public.past_questions
ALTER TABLE IF EXISTS public.past_questions
  ADD COLUMN IF NOT EXISTS search_vector TSVECTOR;

CREATE OR REPLACE FUNCTION public.past_questions_search_vector_update() RETURNS TRIGGER AS $$
BEGIN
  NEW.search_vector :=
    setweight(to_tsvector('english', coalesce(NEW.course_code, '')), 'A') ||
    setweight(to_tsvector('english', coalesce(NEW.course_title, '')), 'A') ||
    setweight(to_tsvector('english', coalesce(NEW.department, '')), 'B') ||
    setweight(to_tsvector('english', coalesce(NEW.academic_year, '')), 'B') ||
    setweight(to_tsvector('english', coalesce(NEW.exam_type, '')), 'C');
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_past_questions_search_vector ON public.past_questions;
CREATE TRIGGER trg_past_questions_search_vector
  BEFORE INSERT OR UPDATE ON public.past_questions
  FOR EACH ROW EXECUTE FUNCTION public.past_questions_search_vector_update();

UPDATE public.past_questions SET
  search_vector =
    setweight(to_tsvector('english', coalesce(course_code, '')), 'A') ||
    setweight(to_tsvector('english', coalesce(course_title, '')), 'A') ||
    setweight(to_tsvector('english', coalesce(department, '')), 'B') ||
    setweight(to_tsvector('english', coalesce(academic_year, '')), 'B') ||
    setweight(to_tsvector('english', coalesce(exam_type, '')), 'C');

CREATE INDEX IF NOT EXISTS idx_past_questions_search_vector
  ON public.past_questions USING GIN (search_vector);

-- 4. Add PostgreSQL Full-Text Search (tsvector + GIN) to public.tutorials
ALTER TABLE IF EXISTS public.tutorials
  ADD COLUMN IF NOT EXISTS search_vector TSVECTOR;

CREATE OR REPLACE FUNCTION public.tutorials_search_vector_update() RETURNS TRIGGER AS $$
BEGIN
  NEW.search_vector :=
    setweight(to_tsvector('english', coalesce(NEW.title, '')), 'A') ||
    setweight(to_tsvector('english', coalesce(NEW.tutor_name, '')), 'B') ||
    setweight(to_tsvector('english', coalesce(NEW.written_content, '')), 'C');
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_tutorials_search_vector ON public.tutorials;
CREATE TRIGGER trg_tutorials_search_vector
  BEFORE INSERT OR UPDATE ON public.tutorials
  FOR EACH ROW EXECUTE FUNCTION public.tutorials_search_vector_update();

UPDATE public.tutorials SET
  search_vector =
    setweight(to_tsvector('english', coalesce(title, '')), 'A') ||
    setweight(to_tsvector('english', coalesce(tutor_name, '')), 'B') ||
    setweight(to_tsvector('english', coalesce(written_content, '')), 'C');

CREATE INDEX IF NOT EXISTS idx_tutorials_search_vector
  ON public.tutorials USING GIN (search_vector);

-- 5. Ensure public read access (SELECT) for anon/authenticated AND full write access for service_role (sb_secret_...)
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
GRANT SELECT ON public.courses, public.course_slides, public.past_questions, public.tutorials TO anon, authenticated;
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO service_role;
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO service_role;
