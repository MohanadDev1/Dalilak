import type { CategoryItem, SubcategoryItem } from "./types";

export const CATEGORY_SLUG_REGEX = /^[a-z0-9]+(-[a-z0-9]+)*$/;
export const MIN_CATEGORY_NAME_LENGTH = 2;
export const MAX_CATEGORY_NAME_LENGTH = 120;
export const MAX_CATEGORY_DESCRIPTION_LENGTH = 600;

/**
 * Database seed snapshot mirroring `20261110000008_categories_and_specializations.sql`.
 * Used strictly by `src/features/categories/queries.ts` when Supabase environment
 * variables are not configured in local development.
 * UI components must NEVER import this constant directly.
 */
export const INITIAL_CATEGORIES_SEED: readonly CategoryItem[] = [
  {
    id: "11111111-1111-4111-8111-111111111101",
    slug: "educational-services",
    nameAr: "الخدمات التعليمية",
    nameEn: "Educational Services",
    descriptionAr:
      "دروس خصوصية، تدريس أكاديمي، دورات تدريبية، ودعم تعليمي شامل لطلاب المدارس والجامعات.",
    descriptionEn:
      "Private tutoring, academic teaching, structured educational courses, and comprehensive student learning support.",
    iconName: "GraduationCap",
    sortOrder: 1,
    isActive: true,
  },
  {
    id: "11111111-1111-4111-8111-111111111102",
    slug: "technical-services",
    nameAr: "الخدمات التقنية",
    nameEn: "Technical Services",
    descriptionAr:
      "تطوير تطبيقات الجوال والمواقع الإلكترونية، تصميم واجهات وتجربة المستخدم، تحليل البيانات، والاستشارات التقنية.",
    descriptionEn:
      "Mobile app development, web engineering, UI/UX design, data analysis, and specialized technical consulting.",
    iconName: "Code",
    sortOrder: 2,
    isActive: true,
  },
  {
    id: "11111111-1111-4111-8111-111111111103",
    slug: "academic-services",
    nameAr: "الخدمات الأكاديمية",
    nameEn: "Academic Services",
    descriptionAr:
      "التوجيه في مشاريع التخرج، الاستشارات الأكاديمية، مراجعة المشاريع، والإرشاد البحثي والمنهجي.",
    descriptionEn:
      "Graduation project guidance, academic consulting, project review, and rigorous research methodology support.",
    iconName: "BookOpen",
    sortOrder: 3,
    isActive: true,
  },
  {
    id: "11111111-1111-4111-8111-111111111104",
    slug: "creative-services",
    nameAr: "الخدمات الإبداعية",
    nameEn: "Creative Services",
    descriptionAr:
      "التصميم الجرافيكي، مونتاج وتحرير الفيديو، التصوير الفوتوغرافي، وكتابة وصناعة المحتوى الإبداعي.",
    descriptionEn:
      "Graphic design, video editing, professional photography, and engaging creative content writing.",
    iconName: "Palette",
    sortOrder: 4,
    isActive: true,
  },
  {
    id: "11111111-1111-4111-8111-111111111105",
    slug: "professional-services",
    nameAr: "الخدمات المهنية",
    nameEn: "Professional Services",
    descriptionAr:
      "الترجمة الاحترافية، المحاسبة والخدمات المالية، إعداد وتجهيز البيانات، والخدمات المهنية التخصصية الأخرى.",
    descriptionEn:
      "Professional translation, accounting, structured data preparation, and specialized business services.",
    iconName: "Briefcase",
    sortOrder: 5,
    isActive: true,
  },
] as const;

export const INITIAL_SUBCATEGORIES_SEED: readonly SubcategoryItem[] = [
  // 1. Educational Services
  {
    id: "22222222-2222-4222-8222-222222220101",
    categoryId: "11111111-1111-4111-8111-111111111101",
    slug: "private-tutoring",
    nameAr: "الدروس الخصوصية",
    nameEn: "Private tutoring",
    descriptionAr:
      "جلسات تعليمية فردية أو لمجموعات صغيرة حضورياً أو عن بُعد لتعزيز الفهم الدراسي.",
    descriptionEn:
      "One-on-one or small-group tutoring sessions in-person or remotely tailored to student needs.",
    iconName: "UserCheck",
    sortOrder: 1,
    isActive: true,
  },
  {
    id: "22222222-2222-4222-8222-222222220102",
    categoryId: "11111111-1111-4111-8111-111111111101",
    slug: "academic-teaching",
    nameAr: "التدريس الأكاديمي",
    nameEn: "Academic teaching",
    descriptionAr:
      "شرح المقررات الجامعية والمناهج الأكاديمية المتخصصة بأسلوب منهجي واضح.",
    descriptionEn:
      "Structured instruction for university-level curricula and foundational academic subjects.",
    iconName: "GraduationCap",
    sortOrder: 2,
    isActive: true,
  },
  {
    id: "22222222-2222-4222-8222-222222220103",
    categoryId: "11111111-1111-4111-8111-111111111101",
    slug: "educational-courses",
    nameAr: "الدورات التعليمية",
    nameEn: "Educational courses",
    descriptionAr:
      "برامج ودورات تدريبية متكاملة لتطوير المهارات العلمية والعملية.",
    descriptionEn:
      "Comprehensive training programs and modular courses for skill building and exam readiness.",
    iconName: "Presentation",
    sortOrder: 3,
    isActive: true,
  },
  {
    id: "22222222-2222-4222-8222-222222220104",
    categoryId: "11111111-1111-4111-8111-111111111101",
    slug: "academic-support",
    nameAr: "الدعم الأكاديمي",
    nameEn: "Academic support",
    descriptionAr:
      "متابعة دراسية مستمرة، تحضير للاختبارات، وتنمية مهارات التعلم الفعال.",
    descriptionEn:
      "Ongoing study coaching, exam preparation, and learning methodology support.",
    iconName: "LifeBuoy",
    sortOrder: 4,
    isActive: true,
  },

  // 2. Technical Services
  {
    id: "22222222-2222-4222-8222-222222220201",
    categoryId: "11111111-1111-4111-8111-111111111102",
    slug: "mobile-application-development",
    nameAr: "تطوير تطبيقات الجوال",
    nameEn: "Mobile application development",
    descriptionAr:
      "تصميم وبرمجة تطبيقات الهواتف الذكية لأنظمة Android و iOS والتطبيقات الهجينة.",
    descriptionEn:
      "Native and cross-platform mobile application engineering for Android and iOS.",
    iconName: "Smartphone",
    sortOrder: 1,
    isActive: true,
  },
  {
    id: "22222222-2222-4222-8222-222222220202",
    categoryId: "11111111-1111-4111-8111-111111111102",
    slug: "website-development",
    nameAr: "تطوير المواقع الإلكترونية",
    nameEn: "Website development",
    descriptionAr:
      "بناء وتطوير المواقع التعريفية، المنصات التفاعلية، وتطبيقات الويب المتكاملة.",
    descriptionEn:
      "Full-stack website engineering, web applications, and modern responsive portals.",
    iconName: "Globe",
    sortOrder: 2,
    isActive: true,
  },
  {
    id: "22222222-2222-4222-8222-222222220203",
    categoryId: "11111111-1111-4111-8111-111111111102",
    slug: "ui-ux-design",
    nameAr: "تصميم واجهات وتجربة المستخدم (UI/UX)",
    nameEn: "UI/UX design",
    descriptionAr:
      "تصميم واجهات رقمية عصرية، نماذج تفاعلية، وتحسين تجربة المستخدم.",
    descriptionEn:
      "User research, wireframing, interactive prototyping, and digital interface design.",
    iconName: "Layout",
    sortOrder: 3,
    isActive: true,
  },
  {
    id: "22222222-2222-4222-8222-222222220204",
    categoryId: "11111111-1111-4111-8111-111111111102",
    slug: "data-analysis",
    nameAr: "تحليل البيانات",
    nameEn: "Data analysis",
    descriptionAr:
      "تحليل البيانات الإحصائية، بناء لوحات المعلومات، واستخلاص الرؤى والنتائج.",
    descriptionEn:
      "Statistical analysis, dashboard visualization, data modeling, and actionable reporting.",
    iconName: "BarChart3",
    sortOrder: 4,
    isActive: true,
  },
  {
    id: "22222222-2222-4222-8222-222222220205",
    categoryId: "11111111-1111-4111-8111-111111111102",
    slug: "technical-consulting",
    nameAr: "الاستشارات التقنية",
    nameEn: "Technical consulting",
    descriptionAr:
      "تقييم البنية التقنية، اختيار التقنيات المناسبة، وحل المشكلات البرمجية والهندسية.",
    descriptionEn:
      "System architecture review, technology stack advisory, and technical troubleshooting.",
    iconName: "Cpu",
    sortOrder: 5,
    isActive: true,
  },

  // 3. Academic Services
  {
    id: "22222222-2222-4222-8222-222222220301",
    categoryId: "11111111-1111-4111-8111-111111111103",
    slug: "graduation-project-guidance",
    nameAr: "التوجيه في مشاريع التخرج",
    nameEn: "Graduation project guidance",
    descriptionAr:
      "إشراف وتوجيه منهجي وتطبيقي لطلاب الجامعات في تخطيط وتنفيذ مشاريع التخرج.",
    descriptionEn:
      "Structured mentorship and technical guidance for university graduation projects.",
    iconName: "Compass",
    sortOrder: 1,
    isActive: true,
  },
  {
    id: "22222222-2222-4222-8222-222222220302",
    categoryId: "11111111-1111-4111-8111-111111111103",
    slug: "academic-consulting",
    nameAr: "الاستشارات الأكاديمية",
    nameEn: "Academic consulting",
    descriptionAr:
      "تقديم المشورة الأكاديمية لاختيار التخصصات، الخطط البحثية، والمسارات العلمية.",
    descriptionEn:
      "Advisory on academic pathways, research proposals, and curriculum planning.",
    iconName: "Lightbulb",
    sortOrder: 2,
    isActive: true,
  },
  {
    id: "22222222-2222-4222-8222-222222220303",
    categoryId: "11111111-1111-4111-8111-111111111103",
    slug: "project-review",
    nameAr: "مراجعة المشاريع",
    nameEn: "Project review",
    descriptionAr:
      "تقييم ومراجعة المشاريع والتقارير العلمية وتقديم ملاحظات بناءة لتحسين الجودة.",
    descriptionEn:
      "Constructive evaluation, technical auditing, and quality review for academic projects.",
    iconName: "ClipboardCheck",
    sortOrder: 3,
    isActive: true,
  },
  {
    id: "22222222-2222-4222-8222-222222220304",
    categoryId: "11111111-1111-4111-8111-111111111103",
    slug: "research-guidance",
    nameAr: "الإرشاد البحثي",
    nameEn: "Research guidance",
    descriptionAr:
      "دعم الباحثين في تصميم منهجية البحث، توثيق المراجع، والتحليل العلمي.",
    descriptionEn:
      "Methodology design, literature review organization, citation standards, and research mentoring.",
    iconName: "BookOpen",
    sortOrder: 4,
    isActive: true,
  },

  // 4. Creative Services
  {
    id: "22222222-2222-4222-8222-222222220401",
    categoryId: "11111111-1111-4111-8111-111111111104",
    slug: "graphic-design",
    nameAr: "التصميم الجرافيكي",
    nameEn: "Graphic design",
    descriptionAr:
      "تصميم الهويات البصرية، الشعارات، المطبوعات، وتصاميم منصات التواصل الاجتماعي.",
    descriptionEn:
      "Brand identity, logo design, print collateral, and visual communication assets.",
    iconName: "Palette",
    sortOrder: 1,
    isActive: true,
  },
  {
    id: "22222222-2222-4222-8222-222222220402",
    categoryId: "11111111-1111-4111-8111-111111111104",
    slug: "video-editing",
    nameAr: "مونتاج وتحرير الفيديو",
    nameEn: "Video editing",
    descriptionAr:
      "تحرير الفيديو الاحترافي، المؤثرات البصرية، وتجهيز المرئيات التعليمية والإعلانية.",
    descriptionEn:
      "Post-production video editing, motion graphics, color grading, and multimedia production.",
    iconName: "Film",
    sortOrder: 2,
    isActive: true,
  },
  {
    id: "22222222-2222-4222-8222-222222220403",
    categoryId: "11111111-1111-4111-8111-111111111104",
    slug: "photography",
    nameAr: "التصوير الفوتوغرافي",
    nameEn: "Photography",
    descriptionAr:
      "التصوير الفوتوغرافي للمنتجات، الفعاليات، والبورتريه المهني ومعالجة الصور.",
    descriptionEn:
      "Product, event, architectural, and professional portrait photography and retouching.",
    iconName: "Camera",
    sortOrder: 3,
    isActive: true,
  },
  {
    id: "22222222-2222-4222-8222-222222220404",
    categoryId: "11111111-1111-4111-8111-111111111104",
    slug: "content-writing",
    nameAr: "كتابة المحتوى",
    nameEn: "Content writing",
    descriptionAr:
      "كتابة المقالات، المحتوى الرقمي، النصوص التسويقية، والتحرير الإبداعي باللغتين العربية والإنجليزية.",
    descriptionEn:
      "Articles, copywriting, educational scripts, and bilingual editorial content creation.",
    iconName: "PenTool",
    sortOrder: 4,
    isActive: true,
  },

  // 5. Professional Services
  {
    id: "22222222-2222-4222-8222-222222220501",
    categoryId: "11111111-1111-4111-8111-111111111105",
    slug: "translation",
    nameAr: "الترجمة",
    nameEn: "Translation",
    descriptionAr:
      "ترجمة تحريرية ومهنية دقيقة للوثائق، الأبحاث، والمحتوى المتخصص بين العربية والإنجليزية.",
    descriptionEn:
      "Accurate bilingual translation and localization for technical, academic, and business documents.",
    iconName: "Languages",
    sortOrder: 1,
    isActive: true,
  },
  {
    id: "22222222-2222-4222-8222-222222220502",
    categoryId: "11111111-1111-4111-8111-111111111105",
    slug: "accounting",
    nameAr: "المحاسبة",
    nameEn: "Accounting",
    descriptionAr:
      "مسك الدفاتر، إعداد التقارير المالية، تنظيم الحسابات، والاستشارات المحاسبية.",
    descriptionEn:
      "Bookkeeping, financial statement preparation, cost tracking, and accounting advisory.",
    iconName: "Calculator",
    sortOrder: 2,
    isActive: true,
  },
  {
    id: "22222222-2222-4222-8222-222222220503",
    categoryId: "11111111-1111-4111-8111-111111111105",
    slug: "data-preparation",
    nameAr: "إعداد وتجهيز البيانات",
    nameEn: "Data preparation",
    descriptionAr:
      "إدخال وتنظيم البيانات، تنظيف الجداول، وأرشفة الملفات الرقمية بدقة عالية.",
    descriptionEn:
      "Structured data entry, spreadsheet organization, data cleaning, and digital archiving.",
    iconName: "FileSpreadsheet",
    sortOrder: 3,
    isActive: true,
  },
  {
    id: "22222222-2222-4222-8222-222222220504",
    categoryId: "11111111-1111-4111-8111-111111111105",
    slug: "other-professional-services",
    nameAr: "خدمات مهنية أخرى",
    nameEn: "Other professional services",
    descriptionAr:
      "خدمات إدارية واستشارية ومهنية متنوعة تلبي احتياجات الأفراد والمشاريع.",
    descriptionEn:
      "Specialized administrative, operational, and business support services.",
    iconName: "Briefcase",
    sortOrder: 4,
    isActive: true,
  },
] as const;
