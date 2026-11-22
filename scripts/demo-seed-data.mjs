/**
 * Compact, realistic Yemeni demo dataset for MASARIK (T-046).
 *
 * Design principles:
 * - Covers ALL 5 existing active categories without altering or duplicating them.
 * - Zero Supabase Storage uploads and zero Base64 blobs (uses verified lightweight external HTTPS URLs).
 * - Deterministic UUIDs (`d0460000-0000-4000-8000-...`) and `@demo.masarik.local` accounts
 *   for strict idempotency and safe surgical cleanup without touching real user data.
 * - Standard `role: "user"` on all demo accounts (never elevates privileges).
 */

export const CATEGORY_SLUGS = {
  educational: "educational-services",
  technical: "technical-services",
  academic: "academic-services",
  creative: "creative-services",
  professional: "professional-services",
};

export const DEMO_USERS = [
  // 5 Demo Service Providers (1 flagship provider per active category)
  {
    key: "provider_sami",
    kind: "provider",
    email: "demo-sami-alabsi@demo.masarik.local",
    full_name: "أ. سامي العبسي",
    avatar_url:
      "https://images.unsplash.com/photo-1560250097-0b93528c311a?auto=format&fit=crop&w=256&h=256&q=75",
    bio: "معلم رياضيات وفيزياء بخبرة تدريسية للثانوية العامة والمرحلة الجامعية في صنعاء.",
    city: "صنعاء",
    area: "مديرية السبعين",
    locationSlug: "sanaa-al-sabeen",
    phone: "+967770000101",
    contact_email: "demo-sami-alabsi@demo.masarik.local",
    is_phone_visible: true,
    is_email_visible: true,
    preferred_locale: "ar",
  },
  {
    key: "provider_tariq",
    kind: "provider",
    email: "demo-tariq-bawazir@demo.masarik.local",
    full_name: "م. طارق باوزير",
    avatar_url:
      "https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?auto=format&fit=crop&w=256&h=256&q=75",
    bio: "مهندس برمجيات ومصمم واجهات مستخدم متخصص في تطوير المواقع وتطبيقات الجوال الحديثة.",
    city: "عدن",
    area: "خور مكسر",
    locationSlug: "aden-khormaksar",
    phone: "+967730000102",
    contact_email: "demo-tariq-bawazir@demo.masarik.local",
    is_phone_visible: true,
    is_email_visible: true,
    preferred_locale: "ar",
  },
  {
    key: "provider_amal",
    kind: "provider",
    email: "demo-amal-alsharabi@demo.masarik.local",
    full_name: "د. أمل الشرعبي",
    avatar_url:
      "https://images.unsplash.com/photo-1573496359142-b8d87734a5a2?auto=format&fit=crop&w=256&h=256&q=75",
    bio: "مستشارة أكاديمية وباحثة متخصصة في توجيه مشاريع التخرج ومراجعة الخطط البحثية.",
    city: "تعز",
    area: "مديرية القاهرة",
    locationSlug: "taiz-al-qahirah",
    phone: "+967710000103",
    contact_email: "demo-amal-alsharabi@demo.masarik.local",
    is_phone_visible: false,
    is_email_visible: true,
    preferred_locale: "ar",
  },
  {
    key: "provider_reem",
    kind: "provider",
    email: "demo-reem-alamoudi@demo.masarik.local",
    full_name: "ريم العمودي",
    avatar_url:
      "https://images.unsplash.com/photo-1580489944761-15a19d654956?auto=format&fit=crop&w=256&h=256&q=75",
    bio: "مصممة هوية بصرية ومصورة منتجات ومحررة فيديو للمشاريع والمتاجر الناشئة في حضرموت.",
    city: "حضرموت",
    area: "المكلا",
    locationSlug: "hadramaut-mukalla",
    phone: "+967710000104",
    contact_email: "demo-reem-alamoudi@demo.masarik.local",
    is_phone_visible: true,
    is_email_visible: true,
    preferred_locale: "ar",
  },
  {
    key: "provider_khaled",
    kind: "provider",
    email: "demo-khaled-almakhlafi@demo.masarik.local",
    full_name: "خالد المخلافي",
    avatar_url:
      "https://images.unsplash.com/photo-1472099645785-5658abf4ff4e?auto=format&fit=crop&w=256&h=256&q=75",
    bio: "محاسب ومترجم تجاري يقدم خدمات تنظيم الحسابات وترجمة الوثائق للمشاريع الصغيرة.",
    city: "إب",
    area: "مديرية الظهار",
    locationSlug: "ibb-al-dhihar",
    phone: "+967770000105",
    contact_email: "demo-khaled-almakhlafi@demo.masarik.local",
    is_phone_visible: false,
    is_email_visible: false,
    preferred_locale: "ar",
  },

  // 2 Demo Customers (standard accounts for realistic requests & verified reviews)
  {
    key: "customer_omar",
    kind: "customer",
    email: "demo-customer-omar@demo.masarik.local",
    full_name: "عمر الحداد",
    avatar_url:
      "https://images.unsplash.com/photo-1500648767791-00dcc994a43e?auto=format&fit=crop&w=256&h=256&q=75",
    bio: "صاحب مشروع تجاري ناشئ في صنعاء أبحث عن خدمات تقنية وإبداعية وتعليمية موثوقة.",
    city: "صنعاء",
    area: "مديرية معين",
    locationSlug: "sanaa-maeen",
    phone: "+967770000201",
    contact_email: "demo-customer-omar@demo.masarik.local",
    is_phone_visible: false,
    is_email_visible: false,
    preferred_locale: "ar",
  },
  {
    key: "customer_sara",
    kind: "customer",
    email: "demo-customer-sara@demo.masarik.local",
    full_name: "سارة باعشن",
    avatar_url:
      "https://images.unsplash.com/photo-1544005313-94ddf0286df2?auto=format&fit=crop&w=256&h=256&q=75",
    bio: null,
    city: "عدن",
    area: "المنصورة",
    locationSlug: "aden-al-mansoora",
    phone: "+967730000202",
    contact_email: "demo-customer-sara@demo.masarik.local",
    is_phone_visible: false,
    is_email_visible: false,
    preferred_locale: "ar",
  },
];

export const DEMO_PROVIDER_PROFILES = [
  {
    id: "d0460000-0000-4000-8000-000000000101",
    userKey: "provider_sami",
    slug: "demo-sami-alabsi",
    display_name: "أ. سامي العبسي",
    headline_ar: "مدرس رياضيات وفيزياء ومدرب مهارات تعليمية",
    headline_en: "Mathematics & Physics Tutor and Skills Trainer",
    bio_ar:
      "أقدم دروساً خصوصية ودورات تعليمية منظمة لطلاب الثانوية والجامعة بأسلوب مبسط يركز على الفهم العميق وحل النماذج الامتحانية.",
    bio_en:
      "Delivering structured private tutoring and focused courses in math, physics, and study skills for high school and university students.",
    primaryCategorySlug: CATEGORY_SLUGS.educational,
    primary_specialization: "الرياضيات والفيزياء واللغة الإنجليزية",
    skills: [
      "الرياضيات الجامعية",
      "الفيزياء",
      "الإعداد للاختبارات",
      "مهارات اللغة الإنجليزية",
    ],
    experience_summary:
      "أكثر من 7 سنوات في التدريس الفردي والجماعي وإعداد الخطط الدراسية للطلاب داخل صنعاء وعن بُعد.",
    city: "صنعاء",
    area: "مديرية السبعين",
    locationSlug: "sanaa-al-sabeen",
    delivery_preference: "both",
    years_of_experience: 7,
    verification_status: "verified",
    verified_at: "2026-10-15T09:00:00Z",
    is_available: true,
    is_published: true,
  },
  {
    id: "d0460000-0000-4000-8000-000000000102",
    userKey: "provider_tariq",
    slug: "demo-tariq-bawazir",
    display_name: "م. طارق باوزير",
    headline_ar: "مهندس برمجيات ومطور مواقع وتطبيقات وواجهات UI/UX",
    headline_en: "Full-Stack Web, Mobile & UI/UX Software Engineer",
    bio_ar:
      "أساعد الشركات ورواد الأعمال على بناء مواقع إلكترونية سريعة وتطبيقات جوال عملية بتجربة مستخدم عربية سلسة وأداء موثوق.",
    bio_en:
      "Helping businesses and startups launch responsive websites, mobile apps, and modern Arabic-first UI/UX systems.",
    primaryCategorySlug: CATEGORY_SLUGS.technical,
    primary_specialization: "تطوير المواقع وتطبيقات الجوال وUI/UX",
    skills: [
      "تطوير المواقع",
      "React و Next.js",
      "تطبيقات الجوال",
      "تصميم UI/UX",
      "قواعد البيانات",
    ],
    experience_summary:
      "6 سنوات خبرة في تنفيذ منصات ويب ومتاجر وتطبيقات خدمية لعملاء في عدن ومختلف المحافظات والمنطقة.",
    city: "عدن",
    area: "خور مكسر",
    locationSlug: "aden-khormaksar",
    delivery_preference: "both",
    years_of_experience: 6,
    verification_status: "verified",
    verified_at: "2026-10-18T11:30:00Z",
    is_available: true,
    is_published: true,
  },
  {
    id: "d0460000-0000-4000-8000-000000000103",
    userKey: "provider_amal",
    slug: "demo-amal-alsharabi",
    display_name: "د. أمل الشرعبي",
    headline_ar: "مستشارة أكاديمية ومشرفة توجيه لمشاريع التخرج والأبحاث",
    headline_en: "Academic Advisor for Graduation Projects & Research",
    bio_ar:
      "أرافق طلاب البكالوريوس والدراسات العليا في صياغة الخطط البحثية، مراجعة الفصول، وتنظيم مشاريع التخرج وفق المعايير الأكاديمية المعتمدة.",
    bio_en:
      "Guiding undergraduate and graduate students through research methodology, thesis structuring, and graduation project reviews.",
    primaryCategorySlug: CATEGORY_SLUGS.academic,
    primary_specialization: "التوجيه البحثي ومشاريع التخرج",
    skills: [
      "مشاريع التخرج",
      "مناهج البحث العلمي",
      "التحليل الإحصائي SPSS",
      "التدقيق والتنسيق APA",
    ],
    experience_summary:
      "9 سنوات في الإرشاد الأكاديمي ومراجعة الأبحاث ومناقشة مشاريع التخرج في التخصصات الإدارية والعلمية.",
    city: "تعز",
    area: "مديرية القاهرة",
    locationSlug: "taiz-al-qahirah",
    delivery_preference: "both",
    years_of_experience: 9,
    verification_status: "verified",
    verified_at: "2026-10-20T08:15:00Z",
    is_available: true,
    is_published: true,
  },
  {
    id: "d0460000-0000-4000-8000-000000000104",
    userKey: "provider_reem",
    slug: "demo-reem-alamoudi",
    display_name: "ريم العمودي",
    headline_ar: "مصممة هوية بصرية ومصورة منتجات ومونتيرة فيديو",
    headline_en: "Brand Identity Designer, Photographer & Video Editor",
    bio_ar:
      "أبتكر هويات بصرية متكاملة وتصويراً احترافياً للمنتجات ومونتاج فيديوهات ترويجية تعكس شخصية علامتك التجارية بوضوح وأناقة.",
    bio_en:
      "Crafting cohesive brand identities, commercial product photography, and engaging promotional video edits.",
    primaryCategorySlug: CATEGORY_SLUGS.creative,
    primary_specialization: "التصميم الجرافيكي والتصوير والمونتاج",
    skills: [
      "الهوية البصرية",
      "التصميم الجرافيكي",
      "تصوير المنتجات",
      "مونتاج الفيديو",
      "Adobe Creative Cloud",
    ],
    experience_summary:
      "5 سنوات خبرة في تصميم الشعارات والحملات البصرية وتصوير المنتجات التجارية في المكلا وحضرموت وعن بُعد.",
    city: "حضرموت",
    area: "المكلا",
    locationSlug: "hadramaut-mukalla",
    delivery_preference: "both",
    years_of_experience: 5,
    verification_status: "verified",
    verified_at: "2026-10-22T14:00:00Z",
    is_available: true,
    is_published: true,
  },
  {
    id: "d0460000-0000-4000-8000-000000000105",
    userKey: "provider_khaled",
    slug: "demo-khaled-almakhlafi",
    display_name: "خالد المخلافي",
    headline_ar: "مترجم وثائق تجارية ومحاسب للمشاريع الصغيرة والمتوسطة",
    headline_en: "Business Translator & SME Financial Accountant",
    bio_ar:
      "أقدم خدمات الترجمة الدقيقة بين العربية والإنجليزية، إلى جانب إعداد القوائم المالية وتنظيم الحسابات اليومية لأصحاب المشاريع.",
    bio_en:
      "Providing accurate Arabic-English business translation alongside practical bookkeeping and financial reporting for SMEs.",
    primaryCategorySlug: CATEGORY_SLUGS.professional,
    primary_specialization: "الترجمة المهنية والمحاسبة المالية",
    skills: [
      "الترجمة التجارية",
      "المحاسبة المالية",
      "إعداد القوائم المالية",
      "جداول Excel المتقدمة",
    ],
    experience_summary:
      "4 سنوات خبرة في مراجعة الحسابات وتنظيم البيانات المالية وترجمة العقود والملفات التعريفية للشركات.",
    city: "إب",
    area: "مديرية الظهار",
    locationSlug: "ibb-al-dhihar",
    delivery_preference: "both",
    years_of_experience: 4,
    verification_status: "pending",
    verified_at: null,
    is_available: false,
    is_published: true,
  },
];

export const DEMO_QUALIFICATIONS = [
  {
    id: "d0460000-0000-4000-8000-000000000201",
    providerId: "d0460000-0000-4000-8000-000000000101",
    title: "بكالوريوس تربية — قسم الرياضيات",
    institution_name: "جامعة صنعاء",
    credential_type: "academic_degree",
    issue_year: 2018,
    verification_status: "verified",
    verified_at: "2026-10-15T09:00:00Z",
  },
  {
    id: "d0460000-0000-4000-8000-000000000202",
    providerId: "d0460000-0000-4000-8000-000000000101",
    title: "شهادة مهارات التدريس التفاعلي الحديث",
    institution_name: "المعهد الوطني للتدريب التربوي",
    credential_type: "certificate",
    issue_year: 2021,
    verification_status: "verified",
    verified_at: "2026-10-15T09:05:00Z",
  },
  {
    id: "d0460000-0000-4000-8000-000000000203",
    providerId: "d0460000-0000-4000-8000-000000000102",
    title: "بكالوريوس هندسة البرمجيات",
    institution_name: "جامعة عدن",
    credential_type: "academic_degree",
    issue_year: 2019,
    verification_status: "verified",
    verified_at: "2026-10-18T11:30:00Z",
  },
  {
    id: "d0460000-0000-4000-8000-000000000204",
    providerId: "d0460000-0000-4000-8000-000000000102",
    title: "شهادة احترافية في تصميم تجربة المستخدم UI/UX",
    institution_name: "أكاديمية التصميم الرقمي",
    credential_type: "certificate",
    issue_year: 2022,
    verification_status: "verified",
    verified_at: "2026-10-18T11:35:00Z",
  },
  {
    id: "d0460000-0000-4000-8000-000000000205",
    providerId: "d0460000-0000-4000-8000-000000000103",
    title: "ماجستير إدارة الأعمال ومناهج البحث العلمي",
    institution_name: "جامعة تعز",
    credential_type: "academic_degree",
    issue_year: 2017,
    verification_status: "verified",
    verified_at: "2026-10-20T08:15:00Z",
  },
  {
    id: "d0460000-0000-4000-8000-000000000206",
    providerId: "d0460000-0000-4000-8000-000000000103",
    title: "دورة متقدمة في التحليل الإحصائي للأبحاث (SPSS)",
    institution_name: "مركز الدراسات التطبيقية",
    credential_type: "training",
    issue_year: 2020,
    verification_status: "verified",
    verified_at: "2026-10-20T08:20:00Z",
  },
  {
    id: "d0460000-0000-4000-8000-000000000207",
    providerId: "d0460000-0000-4000-8000-000000000104",
    title: "دبلوم التصميم الجرافيكي والهوية البصرية",
    institution_name: "معهد الفنون الإبداعية — المكلا",
    credential_type: "certificate",
    issue_year: 2020,
    verification_status: "verified",
    verified_at: "2026-10-22T14:00:00Z",
  },
  {
    id: "d0460000-0000-4000-8000-000000000208",
    providerId: "d0460000-0000-4000-8000-000000000105",
    title: "بكالوريوس محاسبة وإدارة مالية",
    institution_name: "جامعة إب",
    credential_type: "academic_degree",
    issue_year: 2021,
    verification_status: "pending",
    verified_at: null,
  },
];

export const DEMO_SERVICES = [
  // 1. Educational Services (2 services)
  {
    id: "d0460000-0000-4000-8000-000000000301",
    providerId: "d0460000-0000-4000-8000-000000000101",
    categorySlug: CATEGORY_SLUGS.educational,
    subcategorySlug: "private-tutoring",
    locationSlug: "sanaa-al-sabeen",
    slug: "demo-math-physics-tutoring",
    title_ar: "دروس خصوصية في الرياضيات والفيزياء للثانوية والجامعة",
    title_en: "Private Math & Physics Tutoring (High School & University)",
    description_ar:
      "جلسات فردية منظمة لشرح المفاهيم الأساسية، حل المسائل والنماذج الوزارية، ومتابعة أسبوعية لمستوى الطالب حضورياً في صنعاء أو عن بُعد.",
    description_en:
      "Structured one-on-one sessions covering core concepts, exam problem sets, and weekly progress tracking in Sana'a or online.",
    pricing_model: "hourly",
    price_amount: 6000,
    currency_code: "YER",
    pricing_unit: "ساعة",
    delivery_mode: "hybrid",
    delivery_type: "both",
    city: "صنعاء",
    area: "مديرية السبعين",
    cover_image_url:
      "https://images.unsplash.com/photo-1635070041078-e363dbe005cb?auto=format&fit=crop&w=800&q=75",
    status: "published",
  },
  {
    id: "d0460000-0000-4000-8000-000000000302",
    providerId: "d0460000-0000-4000-8000-000000000101",
    categorySlug: CATEGORY_SLUGS.educational,
    subcategorySlug: "educational-courses",
    locationSlug: "sanaa-al-sabeen",
    slug: "demo-english-skills-course",
    title_ar: "دورة مكثفة في مهارات اللغة الإنجليزية للدراسة والأعمال",
    title_en: "Intensive English Course for Study & Workplace",
    description_ar:
      "برنامج تدريبي تفاعلي لمدة 4 أسابيع يركز على المحادثة العملية، الكتابة المهنية، وفهم المصطلحات الأكاديمية والتجارية مع تمارين تطبيقية.",
    description_en:
      "A 4-week interactive training course focused on practical conversation, professional writing, and academic/business vocabulary.",
    pricing_model: "fixed",
    price_amount: 35000,
    currency_code: "YER",
    pricing_unit: "دورة",
    delivery_mode: "remote",
    delivery_type: "remote",
    city: "صنعاء",
    area: "مديرية السبعين",
    cover_image_url:
      "https://images.unsplash.com/photo-1456513080510-7bf3a84b82f8?auto=format&fit=crop&w=800&q=75",
    status: "published",
  },

  // 2. Technical Services (3 services)
  {
    id: "d0460000-0000-4000-8000-000000000303",
    providerId: "d0460000-0000-4000-8000-000000000102",
    categorySlug: CATEGORY_SLUGS.technical,
    subcategorySlug: "website-development",
    locationSlug: "aden-khormaksar",
    slug: "demo-business-websites",
    title_ar: "تطوير مواقع تعريفية ومتاجر إلكترونية متجاوبة للشركات",
    title_en: "Responsive Business Websites & E-Commerce Development",
    description_ar:
      "تصميم وبرمجة موقع إلكتروني سريع ومتوافق مع الجوال ومحركات البحث بدعم كامل للعربية والإنجليزية ولوحة إدارة سهلة لتحديث المحتوى.",
    description_en:
      "Fast, mobile-ready, SEO-friendly business websites and storefronts with full Arabic/English support and easy content management.",
    pricing_model: "starting_at",
    price_amount: 180000,
    currency_code: "YER",
    pricing_unit: "مشروع",
    delivery_mode: "remote",
    delivery_type: "remote",
    city: "عدن",
    area: "خور مكسر",
    cover_image_url:
      "https://images.unsplash.com/photo-1498050108023-c5249f4df085?auto=format&fit=crop&w=800&q=75",
    status: "published",
  },
  {
    id: "d0460000-0000-4000-8000-000000000304",
    providerId: "d0460000-0000-4000-8000-000000000102",
    categorySlug: CATEGORY_SLUGS.technical,
    subcategorySlug: "ui-ux-design",
    locationSlug: "aden-khormaksar",
    slug: "demo-ui-ux-interfaces",
    title_ar: "تصميم واجهات وتجربة المستخدم (UI/UX) للتطبيقات والمواقع",
    title_en: "UI/UX Interface & Prototype Design for Apps and Web",
    description_ar:
      "إعداد مخططات رحلة المستخدم والنماذج التفاعلية على Figma بنظام تصميم متناسق وجاهز للتسليم المباشر لفريق البرمجة.",
    description_en:
      "User flows, interactive Figma prototypes, and developer-ready design systems tailored for modern web and mobile apps.",
    pricing_model: "fixed",
    price_amount: 95000,
    currency_code: "YER",
    pricing_unit: "مشروع",
    delivery_mode: "remote",
    delivery_type: "remote",
    city: "عدن",
    area: "خور مكسر",
    cover_image_url:
      "https://images.unsplash.com/photo-1586717791821-3f44a563fa4c?auto=format&fit=crop&w=800&q=75",
    status: "published",
  },
  {
    id: "d0460000-0000-4000-8000-000000000305",
    providerId: "d0460000-0000-4000-8000-000000000102",
    categorySlug: CATEGORY_SLUGS.technical,
    subcategorySlug: "mobile-application-development",
    locationSlug: "aden-khormaksar",
    slug: "demo-mobile-app-dev",
    title_ar: "تطوير تطبيقات جوال للأندرويد وiOS بواجهات عربية سلسة",
    title_en: "Cross-Platform Mobile App Development (Android & iOS)",
    description_ar:
      "تحليل المتطلبات وتنفيذ تطبيقات جوال متكاملة مع لوحة تحكم وواجهات برمجية آمنة، مع تحديد التكلفة والجدول الزمني حسب نطاق المشروع.",
    description_en:
      "End-to-end Android and iOS mobile app development with secure backend APIs, scoped and quoted based on project requirements.",
    pricing_model: "custom_quote",
    price_amount: null,
    currency_code: "YER",
    pricing_unit: null,
    delivery_mode: "hybrid",
    delivery_type: "both",
    city: "عدن",
    area: "خور مكسر",
    cover_image_url:
      "https://images.unsplash.com/photo-1512941937669-90a1b58e7e9c?auto=format&fit=crop&w=800&q=75",
    status: "published",
  },

  // 3. Academic Services (2 services)
  {
    id: "d0460000-0000-4000-8000-000000000306",
    providerId: "d0460000-0000-4000-8000-000000000103",
    categorySlug: CATEGORY_SLUGS.academic,
    subcategorySlug: "graduation-project-guidance",
    locationSlug: "taiz-al-qahirah",
    slug: "demo-graduation-project-mentoring",
    title_ar: "الإشراف والتوجيه المنهجي لمشاريع التخرج الجامعية",
    title_en: "Structured Mentorship for University Graduation Projects",
    description_ar:
      "توجيه أكاديمي مرحلي لاختيار عنوان المشروع، بناء الفصول النظرية والعملية، ومراجعة عرض المناقشة النهائية مع جلسات متابعة منتظمة.",
    description_en:
      "Step-by-step academic mentoring for topic framing, methodology structure, documentation review, and defense presentation prep.",
    pricing_model: "starting_at",
    price_amount: 55000,
    currency_code: "YER",
    pricing_unit: "مشروع",
    delivery_mode: "hybrid",
    delivery_type: "both",
    city: "تعز",
    area: "مديرية القاهرة",
    cover_image_url:
      "https://images.unsplash.com/photo-1523240795612-9a054b0db644?auto=format&fit=crop&w=800&q=75",
    status: "published",
  },
  {
    id: "d0460000-0000-4000-8000-000000000307",
    providerId: "d0460000-0000-4000-8000-000000000103",
    categorySlug: CATEGORY_SLUGS.academic,
    subcategorySlug: "research-guidance",
    locationSlug: "taiz-al-qahirah",
    slug: "demo-academic-research-review",
    title_ar: "مراجعة وتدقيق خطط الأبحاث والرسائل الأكاديمية",
    title_en: "Academic Research Proposal & Manuscript Review",
    description_ar:
      "فحص منهجي لخطة البحث، توثيق المراجع وفق نظام APA، وتقديم ملاحظات تفصيلية لتحسين التماسك العلمي قبل التسليم الجامعي.",
    description_en:
      "Thorough review of research proposals, APA citation accuracy, and clear actionable notes to strengthen scholarly quality.",
    pricing_model: "fixed",
    price_amount: 30000,
    currency_code: "YER",
    pricing_unit: "مراجعة",
    delivery_mode: "remote",
    delivery_type: "remote",
    city: "تعز",
    area: "مديرية القاهرة",
    cover_image_url:
      "https://images.unsplash.com/photo-1434030216411-0b793f4b4173?auto=format&fit=crop&w=800&q=75",
    status: "published",
  },

  // 4. Creative Services (3 services)
  {
    id: "d0460000-0000-4000-8000-000000000308",
    providerId: "d0460000-0000-4000-8000-000000000104",
    categorySlug: CATEGORY_SLUGS.creative,
    subcategorySlug: "graphic-design",
    locationSlug: "hadramaut-mukalla",
    slug: "demo-brand-identity-design",
    title_ar: "تصميم هوية بصرية وشعار احترافي للعلامات التجارية",
    title_en: "Complete Brand Identity & Logo Design Package",
    description_ar:
      "تصميم شعار أصيل، لوحة ألوان وخطوط متناسقة، ومطبوعات تعريفية وقوالب لمنصات التواصل مع تسليم الملفات المفتوحة عالية الدقة.",
    description_en:
      "Original logo design, color and typography palette, business stationery, and social media templates delivered in print & web formats.",
    pricing_model: "starting_at",
    price_amount: 75000,
    currency_code: "YER",
    pricing_unit: "باقة",
    delivery_mode: "remote",
    delivery_type: "remote",
    city: "حضرموت",
    area: "المكلا",
    cover_image_url:
      "https://images.unsplash.com/photo-1626785774573-4b799315345d?auto=format&fit=crop&w=800&q=75",
    status: "published",
  },
  {
    id: "d0460000-0000-4000-8000-000000000309",
    providerId: "d0460000-0000-4000-8000-000000000104",
    categorySlug: CATEGORY_SLUGS.creative,
    subcategorySlug: "photography",
    locationSlug: "hadramaut-mukalla",
    slug: "demo-product-event-photography",
    title_ar: "تصوير فوتوغرافي احترافي للمنتجات والفعاليات التجارية",
    title_en: "Commercial Product & Event Photography Session",
    description_ar:
      "جلسة تصوير ميدانية للمنتجات أو الفعاليات في المكلا بإضاءة احترافية ومعالجة لونية دقيقة لتجهيز الصور للمتاجر والحملات التسويقية.",
    description_en:
      "On-location product and commercial event photography in Al-Mukalla with studio lighting and color grading ready for marketing.",
    pricing_model: "fixed",
    price_amount: 45000,
    currency_code: "YER",
    pricing_unit: "جلسة",
    delivery_mode: "onsite",
    delivery_type: "in_person",
    city: "حضرموت",
    area: "المكلا",
    cover_image_url:
      "https://images.unsplash.com/photo-1516035069371-29a1b244cc32?auto=format&fit=crop&w=800&q=75",
    status: "published",
  },
  {
    id: "d0460000-0000-4000-8000-000000000310",
    providerId: "d0460000-0000-4000-8000-000000000104",
    categorySlug: CATEGORY_SLUGS.creative,
    subcategorySlug: "video-editing",
    locationSlug: "hadramaut-mukalla",
    slug: "demo-promo-video-editing",
    title_ar: "مونتاج وتحرير فيديوهات ترويجية لمنصات التواصل الاجتماعي",
    title_en: "Promotional Video Editing & Motion Captions",
    description_ar:
      "تقطيع احترافي، تصحيح ألوان، مؤثرات صوتية وعناوين عربية متحركة لفيديوهات الريلز والإعلانات القصيرة بجودة Full HD و4K.",
    description_en:
      "Clean editing, color correction, sound polish, and Arabic captions for promotional reels and short social ads.",
    pricing_model: "fixed",
    price_amount: 25000,
    currency_code: "YER",
    pricing_unit: "فيديو",
    delivery_mode: "remote",
    delivery_type: "remote",
    city: "حضرموت",
    area: "المكلا",
    cover_image_url:
      "https://images.unsplash.com/photo-1574717024653-61fd2cf4d44d?auto=format&fit=crop&w=800&q=75",
    status: "published",
  },

  // 5. Professional Services (2 services)
  {
    id: "d0460000-0000-4000-8000-000000000311",
    providerId: "d0460000-0000-4000-8000-000000000105",
    categorySlug: CATEGORY_SLUGS.professional,
    subcategorySlug: "translation",
    locationSlug: "ibb-al-dhihar",
    slug: "demo-business-translation",
    title_ar: "ترجمة احترافية للوثائق والمحتوى التجاري (عربي ↔ إنجليزي)",
    title_en: "Professional Arabic ↔ English Business & Document Translation",
    description_ar:
      "ترجمة بشرية دقيقة للعقود، الملفات التعريفية، والتقارير التجارية مع مراجعة لغوية وتنسيق مطابق للملف الأصلي.",
    description_en:
      "Accurate human translation for contracts, company profiles, and business reports with proofreading and preserved formatting.",
    pricing_model: "fixed",
    price_amount: 12000,
    currency_code: "YER",
    pricing_unit: "ألف كلمة",
    delivery_mode: "remote",
    delivery_type: "remote",
    city: "إب",
    area: "مديرية الظهار",
    cover_image_url:
      "https://images.unsplash.com/photo-1455390582262-044cdead277a?auto=format&fit=crop&w=800&q=75",
    status: "published",
  },
  {
    id: "d0460000-0000-4000-8000-000000000312",
    providerId: "d0460000-0000-4000-8000-000000000105",
    categorySlug: CATEGORY_SLUGS.professional,
    subcategorySlug: "accounting",
    locationSlug: "ibb-al-dhihar",
    slug: "demo-sme-accounting",
    title_ar: "إعداد القوائم المالية وتنظيم الحسابات للمشاريع الصغيرة",
    title_en: "SME Bookkeeping & Monthly Financial Statements",
    description_ar:
      "ترتيب القيود اليومية، إعداد تقارير الأرباح والخسائر والتدفقات النقدية، وتجهيز قوالب متابعة مالية واضحة لأصحاب المحلات والشركات.",
    description_en:
      "Daily ledger organization, profit-and-loss statements, cash flow tracking, and practical Excel templates for small businesses.",
    pricing_model: "starting_at",
    price_amount: 65000,
    currency_code: "YER",
    pricing_unit: "شهرياً",
    delivery_mode: "hybrid",
    delivery_type: "both",
    city: "إب",
    area: "مديرية الظهار",
    cover_image_url:
      "https://images.unsplash.com/photo-1554224155-6726b3ff858f?auto=format&fit=crop&w=800&q=75",
    status: "published",
  },
];

export const DEMO_PORTFOLIO_ITEMS = [
  {
    id: "d0460000-0000-4000-8000-000000000401",
    providerId: "d0460000-0000-4000-8000-000000000101",
    title: "منهج تدريبي مبسّط لرياضيات الثانوية العامة",
    description:
      "سلسلة مذكرات وتمارين محلولة ساعدت أكثر من 40 طالباً على رفع معدلاتهم في الاختبارات النهائية.",
    image_url:
      "https://images.unsplash.com/photo-1503676260728-1c00da094a0b?auto=format&fit=crop&w=800&q=75",
    is_published: true,
  },
  {
    id: "d0460000-0000-4000-8000-000000000402",
    providerId: "d0460000-0000-4000-8000-000000000102",
    title: "منصة حجز مواعيد طبية متجاوبة",
    description:
      "موقع ويب متكامل لعيادة تخصصية في عدن مع لوحة إدارة للمواعيد وتنبيهات تلقائية للمرضى.",
    image_url:
      "https://images.unsplash.com/photo-1551288049-bebda4e38f71?auto=format&fit=crop&w=800&q=75",
    is_published: true,
  },
  {
    id: "d0460000-0000-4000-8000-000000000403",
    providerId: "d0460000-0000-4000-8000-000000000102",
    title: "تطبيق متجر محلي لتوصيل الطلبات",
    description:
      "تصميم واجهات وتطوير تطبيق جوال سريع بعربية واضحة وتتبع مباشر لحالة الطلب.",
    image_url:
      "https://images.unsplash.com/photo-1555774698-0b77e0d5fac6?auto=format&fit=crop&w=800&q=75",
    is_published: true,
  },
  {
    id: "d0460000-0000-4000-8000-000000000404",
    providerId: "d0460000-0000-4000-8000-000000000103",
    title: "دليل إعداد وتنسيق مشاريع التخرج الجامعية",
    description:
      "قالب منهجي متكامل لصياغة خطة البحث وتوثيق المصادر العلمية وفق معايير الجامعات اليمنية.",
    image_url:
      "https://images.unsplash.com/photo-1456735190827-d1262f71b8a3?auto=format&fit=crop&w=800&q=75",
    is_published: true,
  },
  {
    id: "d0460000-0000-4000-8000-000000000405",
    providerId: "d0460000-0000-4000-8000-000000000104",
    title: "هوية بصرية متكاملة لمحمصة قهوة يمنية",
    description:
      "تصميم الشعار وعبوات التغليف ودليل الهوية البصرية لعلامة قهوة مختصة في حضرموت.",
    image_url:
      "https://images.unsplash.com/photo-1558655146-9f40138edfeb?auto=format&fit=crop&w=800&q=75",
    is_published: true,
  },
  {
    id: "d0460000-0000-4000-8000-000000000406",
    providerId: "d0460000-0000-4000-8000-000000000104",
    title: "جلسة تصوير منتجات عسل وتمور طبيعية",
    description:
      "تصوير تجاري احترافي للمتجر الإلكتروني والحملات الإعلانية مع إضاءة دافئة ومظهر فاخر.",
    image_url:
      "https://images.unsplash.com/photo-1542038784456-1ea8e935640e?auto=format&fit=crop&w=800&q=75",
    is_published: true,
  },
  {
    id: "d0460000-0000-4000-8000-000000000407",
    providerId: "d0460000-0000-4000-8000-000000000105",
    title: "لوحة تقارير مالية ومتابعة مصروفات لمشروع تجاري",
    description:
      "نظام تقارير شهري منظم لمتابعة المبيعات والمصروفات وصافي الأرباح لمؤسسة تجارية في إب.",
    image_url:
      "https://images.unsplash.com/photo-1460925895917-afdab827c52f?auto=format&fit=crop&w=800&q=75",
    is_published: true,
  },
];

/**
 * 9 realistic demo service requests covering ALL 6 lifecycle states:
 * - pending (1)
 * - accepted (1)
 * - in_progress (1)
 * - completed (4) — each backs a verified demo review
 * - rejected (1)
 * - cancelled (1)
 *
 * Transitions are applied step-by-step respecting `validate_service_request_status_transition`.
 */
export const DEMO_SERVICE_REQUESTS = [
  {
    id: "d0460000-0000-4000-8000-000000000501",
    customerKey: "customer_omar",
    providerId: "d0460000-0000-4000-8000-000000000102",
    serviceId: "d0460000-0000-4000-8000-000000000303",
    description:
      "أرغب في تطوير موقع تعريفي ومتجر مبسط لعرض منتجات العسل اليمني مع نموذج طلب سريع ودعم كامل للغة العربية.",
    location: "صنعاء — مديرية معين",
    delivery_type: "remote",
    transitions: [], // stays 'pending'
    targetStatus: "pending",
  },
  {
    id: "d0460000-0000-4000-8000-000000000502",
    customerKey: "customer_omar",
    providerId: "d0460000-0000-4000-8000-000000000101",
    serviceId: "d0460000-0000-4000-8000-000000000301",
    description:
      "أحتاج جدول دروس خصوصية في الرياضيات والفيزياء لثلاث جلسات أسبوعياً للتحضير لاختبارات الفصل الثاني.",
    location: "صنعاء — مديرية السبعين",
    delivery_type: "in_person",
    transitions: ["accepted"],
    targetStatus: "accepted",
  },
  {
    id: "d0460000-0000-4000-8000-000000000503",
    customerKey: "customer_omar",
    providerId: "d0460000-0000-4000-8000-000000000102",
    serviceId: "d0460000-0000-4000-8000-000000000304",
    description:
      "تصميم واجهات مستخدم لتطبيق حجز خدمات صيانة منزلية يتضمن 10 شاشات رئيسية ونموذجاً تفاعلياً على Figma.",
    location: null,
    delivery_type: "remote",
    transitions: ["accepted", "in_progress"],
    targetStatus: "in_progress",
  },
  {
    id: "d0460000-0000-4000-8000-000000000504",
    customerKey: "customer_omar",
    providerId: "d0460000-0000-4000-8000-000000000104",
    serviceId: "d0460000-0000-4000-8000-000000000308",
    description:
      "تصميم شعار وهوية بصرية متكاملة لعلامة تجارية جديدة للقهوة والمحامص تشمل الألوان والخطوط وقوالب السوشيال ميديا.",
    location: null,
    delivery_type: "remote",
    transitions: ["accepted", "in_progress", "completed"],
    targetStatus: "completed",
  },
  {
    id: "d0460000-0000-4000-8000-000000000505",
    customerKey: "customer_sara",
    providerId: "d0460000-0000-4000-8000-000000000102",
    serviceId: "d0460000-0000-4000-8000-000000000303",
    description:
      "بناء موقع تعريفي ثنائي اللغة لمكتب استشارات هندسية في عدن مع صفحة أعمال ونموذج تواصل مباشر.",
    location: "عدن — المنصورة",
    delivery_type: "remote",
    transitions: ["accepted", "in_progress", "completed"],
    targetStatus: "completed",
  },
  {
    id: "d0460000-0000-4000-8000-000000000506",
    customerKey: "customer_sara",
    providerId: "d0460000-0000-4000-8000-000000000103",
    serviceId: "d0460000-0000-4000-8000-000000000306",
    description:
      "توجيه ومراجعة منهجية لمشروع تخرج في إدارة الأعمال مع تدقيق الفصول وتجهيز العرض النهائي للمناقشة.",
    location: null,
    delivery_type: "remote",
    transitions: ["accepted", "in_progress", "completed"],
    targetStatus: "completed",
  },
  {
    id: "d0460000-0000-4000-8000-000000000507",
    customerKey: "customer_omar",
    providerId: "d0460000-0000-4000-8000-000000000101",
    serviceId: "d0460000-0000-4000-8000-000000000302",
    description:
      "الالتحاق بدورة مهارات اللغة الإنجليزية للأعمال لتحسين المراسلات والعروض التقديمية للعملاء.",
    location: null,
    delivery_type: "remote",
    transitions: ["accepted", "in_progress", "completed"],
    targetStatus: "completed",
  },
  {
    id: "d0460000-0000-4000-8000-000000000508",
    customerKey: "customer_sara",
    providerId: "d0460000-0000-4000-8000-000000000105",
    serviceId: "d0460000-0000-4000-8000-000000000312",
    description:
      "طلب تنظيم الحسابات وإعداد القوائم المالية الختامية لنهاية الربع الحالي لمؤسسة تجارية ناشئة.",
    location: "عدن — المنصورة",
    delivery_type: "both",
    transitions: ["rejected"],
    targetStatus: "rejected",
  },
  {
    id: "d0460000-0000-4000-8000-000000000509",
    customerKey: "customer_omar",
    providerId: "d0460000-0000-4000-8000-000000000104",
    serviceId: "d0460000-0000-4000-8000-000000000310",
    description:
      "مونتاج فيديو تعريفي قصير مدته 45 ثانية لإطلاق منتج جديد قبل تأجيل موعد الحملة للشهر القادم.",
    location: null,
    delivery_type: "remote",
    transitions: ["cancelled"],
    targetStatus: "cancelled",
  },
];

/**
 * 4 verified demo reviews strictly tied to the 4 completed demo service requests.
 */
export const DEMO_REVIEWS = [
  {
    id: "d0460000-0000-4000-8000-000000000601",
    customerKey: "customer_omar",
    providerId: "d0460000-0000-4000-8000-000000000104",
    serviceRequestId: "d0460000-0000-4000-8000-000000000504",
    rating: 5,
    comment:
      "عمل إبداعي متقن والتزام رائع بالمواعيد. الهوية البصرية جاءت مطابقة تماماً لرؤية المشروع مع تسليم مرتب لجميع الملفات.",
    is_visible: true,
  },
  {
    id: "d0460000-0000-4000-8000-000000000602",
    customerKey: "customer_sara",
    providerId: "d0460000-0000-4000-8000-000000000102",
    serviceRequestId: "d0460000-0000-4000-8000-000000000505",
    rating: 5,
    comment:
      "تنفيذ احترافي وسرعة عالية في التجاوب والتعديلات. الموقع يعمل بسلاسة على الجوال والكمبيوتر وبتصميم عصري أنيق.",
    is_visible: true,
  },
  {
    id: "d0460000-0000-4000-8000-000000000603",
    customerKey: "customer_sara",
    providerId: "d0460000-0000-4000-8000-000000000103",
    serviceRequestId: "d0460000-0000-4000-8000-000000000506",
    rating: 4,
    comment:
      "توجيه علمي منظم وملاحظات دقيقة ساعدتنا كثيراً في تحسين هيكلة البحث والاستعداد لمناقشة مشروع التخرج بثقة.",
    is_visible: true,
  },
  {
    id: "d0460000-0000-4000-8000-000000000604",
    customerKey: "customer_omar",
    providerId: "d0460000-0000-4000-8000-000000000101",
    serviceRequestId: "d0460000-0000-4000-8000-000000000507",
    rating: 4,
    comment:
      "أسلوب شرح واضح ومباشر وتمارين عملية مفيدة جداً. استفدت بشكل ملموس في تنظيم المراسلات اليومية باللغة الإنجليزية.",
    is_visible: true,
  },
];
