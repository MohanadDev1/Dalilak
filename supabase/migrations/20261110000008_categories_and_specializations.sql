-- ============================================================================
-- Migration: 20261110000008_categories_and_specializations.sql
-- Purpose:   Implement Categories & Specializations (TASK T-009):
--            1. Add optional `icon_name` column to `public.subcategories`
--            2. Reinforce RLS policies on `public.categories` and
--               `public.subcategories` so public users only see active
--               categories and active subcategories whose parent category
--               is also active, while write operations are restricted
--               strictly to administrators (`public.is_admin()`)
--            3. Seed the 5 canonical Main Categories and 21 Subcategories
--               with bilingual Arabic and English names, descriptions,
--               icons, and display ordering
-- ============================================================================

BEGIN;

-- 1. Extend `public.subcategories` with optional `icon_name` identifier
ALTER TABLE public.subcategories
  ADD COLUMN IF NOT EXISTS icon_name text NULL;

-- 2. Reinforce Row Level Security (RLS) Policies for `categories` & `subcategories`
ALTER TABLE public.categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subcategories ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "categories_select_public_active_or_staff" ON public.categories;
CREATE POLICY "categories_select_public_active_or_staff"
  ON public.categories
  FOR SELECT
  USING (is_active = true OR public.is_moderator_or_admin());

DROP POLICY IF EXISTS "categories_insert_admin_only" ON public.categories;
CREATE POLICY "categories_insert_admin_only"
  ON public.categories
  FOR INSERT
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "categories_update_admin_only" ON public.categories;
CREATE POLICY "categories_update_admin_only"
  ON public.categories
  FOR UPDATE
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "categories_delete_admin_only" ON public.categories;
CREATE POLICY "categories_delete_admin_only"
  ON public.categories
  FOR DELETE
  USING (public.is_admin());

-- Ensure subcategories are publicly visible ONLY when both the subcategory
-- AND its parent category have `is_active = true`.
DROP POLICY IF EXISTS "subcategories_select_public_active_or_staff" ON public.subcategories;
CREATE POLICY "subcategories_select_public_active_or_staff"
  ON public.subcategories
  FOR SELECT
  USING (
    (
      is_active = true
      AND EXISTS (
        SELECT 1
        FROM public.categories c
        WHERE c.id = subcategories.category_id
          AND c.is_active = true
      )
    )
    OR public.is_moderator_or_admin()
  );

DROP POLICY IF EXISTS "subcategories_insert_admin_only" ON public.subcategories;
CREATE POLICY "subcategories_insert_admin_only"
  ON public.subcategories
  FOR INSERT
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "subcategories_update_admin_only" ON public.subcategories;
CREATE POLICY "subcategories_update_admin_only"
  ON public.subcategories
  FOR UPDATE
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "subcategories_delete_admin_only" ON public.subcategories;
CREATE POLICY "subcategories_delete_admin_only"
  ON public.subcategories
  FOR DELETE
  USING (public.is_admin());

-- 3. Deactivate any legacy placeholder categories not in the 5 Main Categories
UPDATE public.categories
SET is_active = false,
    sort_order = sort_order + 100
WHERE slug NOT IN (
  'educational-services',
  'technical-services',
  'academic-services',
  'creative-services',
  'professional-services'
);

-- 4. Seed the 5 Main Categories (`public.categories`)
INSERT INTO public.categories (
  id,
  slug,
  name_ar,
  name_en,
  description_ar,
  description_en,
  icon_name,
  sort_order,
  is_active
)
VALUES
  (
    '11111111-1111-4111-8111-111111111101',
    'educational-services',
    'الخدمات التعليمية',
    'Educational Services',
    'دروس خصوصية، تدريس أكاديمي، دورات تدريبية، ودعم تعليمي شامل لطلاب المدارس والجامعات.',
    'Private tutoring, academic teaching, structured educational courses, and comprehensive student learning support.',
    'GraduationCap',
    1,
    true
  ),
  (
    '11111111-1111-4111-8111-111111111102',
    'technical-services',
    'الخدمات التقنية',
    'Technical Services',
    'تطوير تطبيقات الجوال والمواقع الإلكترونية، تصميم واجهات وتجربة المستخدم، تحليل البيانات، والاستشارات التقنية.',
    'Mobile app development, web engineering, UI/UX design, data analysis, and specialized technical consulting.',
    'Code',
    2,
    true
  ),
  (
    '11111111-1111-4111-8111-111111111103',
    'academic-services',
    'الخدمات الأكاديمية',
    'Academic Services',
    'التوجيه في مشاريع التخرج، الاستشارات الأكاديمية، مراجعة المشاريع، والإرشاد البحثي والمنهجي.',
    'Graduation project guidance, academic consulting, project review, and rigorous research methodology support.',
    'BookOpen',
    3,
    true
  ),
  (
    '11111111-1111-4111-8111-111111111104',
    'creative-services',
    'الخدمات الإبداعية',
    'Creative Services',
    'التصميم الجرافيكي، مونتاج وتحرير الفيديو، التصوير الفوتوغرافي، وكتابة وصناعة المحتوى الإبداعي.',
    'Graphic design, video editing, professional photography, and engaging creative content writing.',
    'Palette',
    4,
    true
  ),
  (
    '11111111-1111-4111-8111-111111111105',
    'professional-services',
    'الخدمات المهنية',
    'Professional Services',
    'الترجمة الاحترافية، المحاسبة والخدمات المالية، إعداد وتجهيز البيانات، والخدمات المهنية التخصصية الأخرى.',
    'Professional translation, accounting, structured data preparation, and specialized business services.',
    'Briefcase',
    5,
    true
  )
ON CONFLICT (slug) DO UPDATE
SET
  name_ar = EXCLUDED.name_ar,
  name_en = EXCLUDED.name_en,
  description_ar = EXCLUDED.description_ar,
  description_en = EXCLUDED.description_en,
  icon_name = EXCLUDED.icon_name,
  sort_order = EXCLUDED.sort_order,
  is_active = EXCLUDED.is_active;

-- 5. Seed the 21 Official Subcategories (`public.subcategories`)
INSERT INTO public.subcategories (
  id,
  category_id,
  slug,
  name_ar,
  name_en,
  description_ar,
  description_en,
  icon_name,
  sort_order,
  is_active
)
VALUES
  -- 1. Educational Services Subcategories
  (
    '22222222-2222-4222-8222-222222220101',
    (SELECT id FROM public.categories WHERE slug = 'educational-services'),
    'private-tutoring',
    'الدروس الخصوصية',
    'Private tutoring',
    'جلسات تعليمية فردية أو لمجموعات صغيرة حضورياً أو عن بُعد لتعزيز الفهم الدراسي.',
    'One-on-one or small-group tutoring sessions in-person or remotely tailored to student needs.',
    'UserCheck',
    1,
    true
  ),
  (
    '22222222-2222-4222-8222-222222220102',
    (SELECT id FROM public.categories WHERE slug = 'educational-services'),
    'academic-teaching',
    'التدريس الأكاديمي',
    'Academic teaching',
    'شرح المقررات الجامعية والمناهج الأكاديمية المتخصصة بأسلوب منهجي واضح.',
    'Structured instruction for university-level curricula and foundational academic subjects.',
    'GraduationCap',
    2,
    true
  ),
  (
    '22222222-2222-4222-8222-222222220103',
    (SELECT id FROM public.categories WHERE slug = 'educational-services'),
    'educational-courses',
    'الدورات التعليمية',
    'Educational courses',
    'برامج ودورات تدريبية متكاملة لتطوير المهارات العلمية والعملية.',
    'Comprehensive training programs and modular courses for skill building and exam readiness.',
    'Presentation',
    3,
    true
  ),
  (
    '22222222-2222-4222-8222-222222220104',
    (SELECT id FROM public.categories WHERE slug = 'educational-services'),
    'academic-support',
    'الدعم الأكاديمي',
    'Academic support',
    'متابعة دراسية مستمرة، تحضير للاختبارات، وتنمية مهارات التعلم الفعال.',
    'Ongoing study coaching, exam preparation, and learning methodology support.',
    'LifeBuoy',
    4,
    true
  ),

  -- 2. Technical Services Subcategories
  (
    '22222222-2222-4222-8222-222222220201',
    (SELECT id FROM public.categories WHERE slug = 'technical-services'),
    'mobile-application-development',
    'تطوير تطبيقات الجوال',
    'Mobile application development',
    'تصميم وبرمجة تطبيقات الهواتف الذكية لأنظمة Android و iOS والتطبيقات الهجينة.',
    'Native and cross-platform mobile application engineering for Android and iOS.',
    'Smartphone',
    1,
    true
  ),
  (
    '22222222-2222-4222-8222-222222220202',
    (SELECT id FROM public.categories WHERE slug = 'technical-services'),
    'website-development',
    'تطوير المواقع الإلكترونية',
    'Website development',
    'بناء وتطوير المواقع التعريفية، المنصات التفاعلية، وتطبيقات الويب المتكاملة.',
    'Full-stack website engineering, web applications, and modern responsive portals.',
    'Globe',
    2,
    true
  ),
  (
    '22222222-2222-4222-8222-222222220203',
    (SELECT id FROM public.categories WHERE slug = 'technical-services'),
    'ui-ux-design',
    'تصميم واجهات وتجربة المستخدم (UI/UX)',
    'UI/UX design',
    'تصميم واجهات رقمية عصرية، نماذج تفاعلية، وتحسين تجربة المستخدم.',
    'User research, wireframing, interactive prototyping, and digital interface design.',
    'Layout',
    3,
    true
  ),
  (
    '22222222-2222-4222-8222-222222220204',
    (SELECT id FROM public.categories WHERE slug = 'technical-services'),
    'data-analysis',
    'تحليل البيانات',
    'Data analysis',
    'تحليل البيانات الإحصائية، بناء لوحات المعلومات، واستخلاص الرؤى والنتائج.',
    'Statistical analysis, dashboard visualization, data modeling, and actionable reporting.',
    'BarChart3',
    4,
    true
  ),
  (
    '22222222-2222-4222-8222-222222220205',
    (SELECT id FROM public.categories WHERE slug = 'technical-services'),
    'technical-consulting',
    'الاستشارات التقنية',
    'Technical consulting',
    'تقييم البنية التقنية، اختيار التقنيات المناسبة، وحل المشكلات البرمجية والهندسية.',
    'System architecture review, technology stack advisory, and technical troubleshooting.',
    'Cpu',
    5,
    true
  ),

  -- 3. Academic Services Subcategories
  (
    '22222222-2222-4222-8222-222222220301',
    (SELECT id FROM public.categories WHERE slug = 'academic-services'),
    'graduation-project-guidance',
    'التوجيه في مشاريع التخرج',
    'Graduation project guidance',
    'إشراف وتوجيه منهجي وتطبيقي لطلاب الجامعات في تخطيط وتنفيذ مشاريع التخرج.',
    'Structured mentorship and technical guidance for university graduation projects.',
    'Compass',
    1,
    true
  ),
  (
    '22222222-2222-4222-8222-222222220302',
    (SELECT id FROM public.categories WHERE slug = 'academic-services'),
    'academic-consulting',
    'الاستشارات الأكاديمية',
    'Academic consulting',
    'تقديم المشورة الأكاديمية لاختيار التخصصات، الخطط البحثية، والمسارات العلمية.',
    'Advisory on academic pathways, research proposals, and curriculum planning.',
    'Lightbulb',
    2,
    true
  ),
  (
    '22222222-2222-4222-8222-222222220303',
    (SELECT id FROM public.categories WHERE slug = 'academic-services'),
    'project-review',
    'مراجعة المشاريع',
    'Project review',
    'تقييم ومراجعة المشاريع والتقارير العلمية وتقديم ملاحظات بناءة لتحسين الجودة.',
    'Constructive evaluation, technical auditing, and quality review for academic projects.',
    'ClipboardCheck',
    3,
    true
  ),
  (
    '22222222-2222-4222-8222-222222220304',
    (SELECT id FROM public.categories WHERE slug = 'academic-services'),
    'research-guidance',
    'الإرشاد البحثي',
    'Research guidance',
    'دعم الباحثين في تصميم منهجية البحث، توثيق المراجع، والتحليل العلمي.',
    'Methodology design, literature review organization, citation standards, and research mentoring.',
    'BookOpen',
    4,
    true
  ),

  -- 4. Creative Services Subcategories
  (
    '22222222-2222-4222-8222-222222220401',
    (SELECT id FROM public.categories WHERE slug = 'creative-services'),
    'graphic-design',
    'التصميم الجرافيكي',
    'Graphic design',
    'تصميم الهويات البصرية، الشعارات، المطبوعات، وتصاميم منصات التواصل الاجتماعي.',
    'Brand identity, logo design, print collateral, and visual communication assets.',
    'Palette',
    1,
    true
  ),
  (
    '22222222-2222-4222-8222-222222220402',
    (SELECT id FROM public.categories WHERE slug = 'creative-services'),
    'video-editing',
    'مونتاج وتحرير الفيديو',
    'Video editing',
    'تحرير الفيديو الاحترافي، المؤثرات البصرية، وتجهيز المرئيات التعليمية والإعلانية.',
    'Post-production video editing, motion graphics, color grading, and multimedia production.',
    'Film',
    2,
    true
  ),
  (
    '22222222-2222-4222-8222-222222220403',
    (SELECT id FROM public.categories WHERE slug = 'creative-services'),
    'photography',
    'التصوير الفوتوغرافي',
    'Photography',
    'التصوير الفوتوغرافي للمنتجات، الفعاليات، والبورتريه المهني ومعالجة الصور.',
    'Product, event, architectural, and professional portrait photography and retouching.',
    'Camera',
    3,
    true
  ),
  (
    '22222222-2222-4222-8222-222222220404',
    (SELECT id FROM public.categories WHERE slug = 'creative-services'),
    'content-writing',
    'كتابة المحتوى',
    'Content writing',
    'كتابة المقالات، المحتوى الرقمي، النصوص التسويقية، والتحرير الإبداعي باللغتين العربية والإنجليزية.',
    'Articles, copywriting, educational scripts, and bilingual editorial content creation.',
    'PenTool',
    4,
    true
  ),

  -- 5. Professional Services Subcategories
  (
    '22222222-2222-4222-8222-222222220501',
    (SELECT id FROM public.categories WHERE slug = 'professional-services'),
    'translation',
    'الترجمة',
    'Translation',
    'ترجمة تحريرية ومهنية دقيقة للوثائق، الأبحاث، والمحتوى المتخصص بين العربية والإنجليزية.',
    'Accurate bilingual translation and localization for technical, academic, and business documents.',
    'Languages',
    1,
    true
  ),
  (
    '22222222-2222-4222-8222-222222220502',
    (SELECT id FROM public.categories WHERE slug = 'professional-services'),
    'accounting',
    'المحاسبة',
    'Accounting',
    'مسك الدفاتر، إعداد التقارير المالية، تنظيم الحسابات، والاستشارات المحاسبية.',
    'Bookkeeping, financial statement preparation, cost tracking, and accounting advisory.',
    'Calculator',
    2,
    true
  ),
  (
    '22222222-2222-4222-8222-222222220503',
    (SELECT id FROM public.categories WHERE slug = 'professional-services'),
    'data-preparation',
    'إعداد وتجهيز البيانات',
    'Data preparation',
    'إدخال وتنظيم البيانات، تنظيف الجداول، وأرشفة الملفات الرقمية بدقة عالية.',
    'Structured data entry, spreadsheet organization, data cleaning, and digital archiving.',
    'FileSpreadsheet',
    3,
    true
  ),
  (
    '22222222-2222-4222-8222-222222220504',
    (SELECT id FROM public.categories WHERE slug = 'professional-services'),
    'other-professional-services',
    'خدمات مهنية أخرى',
    'Other professional services',
    'خدمات إدارية واستشارية ومهنية متنوعة تلبي احتياجات الأفراد والمشاريع.',
    'Specialized administrative, operational, and business support services.',
    'Briefcase',
    4,
    true
  )
ON CONFLICT (slug) DO UPDATE
SET
  category_id = EXCLUDED.category_id,
  name_ar = EXCLUDED.name_ar,
  name_en = EXCLUDED.name_en,
  description_ar = EXCLUDED.description_ar,
  description_en = EXCLUDED.description_en,
  icon_name = EXCLUDED.icon_name,
  sort_order = EXCLUDED.sort_order,
  is_active = EXCLUDED.is_active;

COMMIT;
