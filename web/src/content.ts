export type Locale = 'en-US' | 'zh-CN' | 'es-US'

export interface SiteContent {
  htmlLang: string
  path: string
  ogLocale: string
  ogImage: string
  meta: { title: string; description: string }
  nav: { story: string; experience: string; how: string; pricing: string; faq: string; start: string }
  menu: { open: string; close: string; scenes: string[] }
  hero: {
    kicker: string
    titleLines: string[]
    synopsis: string
    cta: string
    secondary: string
    meta: string[]
    imageAlt: string
  }
  story: { chapter: string; title: string; body: string; quote: string; details: string[]; imageAlt: string }
  demo: {
    chapter: string
    title: string
    body: string
    sceneLabel: string
    prompt: string
    chooseLabel: string
    snapshotLabel: string
    reset: string
    choices: { id: string; label: string; resultTitle: string; resultBody: string; fact: string }[]
  }
  how: { chapter: string; title: string; steps: { title: string; body: string }[] }
  consent: { chapter: string; title: string; body: string; points: string[]; disclosure: string; imageAlt: string }
  pricing: {
    chapter: string
    title: string
    body: string
    plans: { name: string; price: string; period: string; description: string; features: string[]; cta: string }[]
    note: string
  }
  faq: { chapter: string; title: string; items: { q: string; a: string }[] }
  final: { kicker: string; title: string; body: string; cta: string; note: string; planLabel: string }
  footer: { tagline: string; terms: string; privacy: string; legal: string }
}

export const SITE_URL = 'https://livebeyond.io'
export const BRAND = {
  name: 'LIVE BEYOND',
  slogan: 'Live your life. Live beyond.',
  reality: "Your life doesn't have to end at reality.",
  domain: 'LIVEBEYOND.IO',
}

export const content: Record<Locale, SiteContent> = {
  'en-US': {
    htmlLang: 'en-US', path: '/', ogLocale: 'en_US', ogImage: '/media/og-en.jpg',
    meta: {
      title: 'LIVE BEYOND — Live your life. Live beyond.',
      description: "Your life doesn't have to end at reality. Enter The Gilded Age with 26 core characters and 182 interactive decisions shaped by your portrait and choices.",
    },
    nav: { story: 'The film', experience: 'Experience', how: 'How it works', pricing: 'Pricing', faq: 'FAQ', start: 'Start free' },
    menu: { open: 'Open navigation', close: 'Close navigation', scenes: ['Opening', 'The film', 'Your choice', 'The process', 'Your rights', 'Pricing', 'Begin'] },
    hero: {
      kicker: 'THE GILDED AGE · AN INTERACTIVE LITERARY ADAPTATION',
      titleLines: ['YOUR FACE.', 'YOUR CHOICES.', 'YOUR FILM.'],
      synopsis: 'Enter The Gilded Age. Choose one of 26 core characters, make irreversible decisions, and watch a new branch of the 1873 novel unfold around you.',
      cta: 'Start your free episode', secondary: 'Enter the story',
      meta: ['FIRST EPISODE FREE', 'EN · 中文 · ES', 'AI-GENERATED FILM'], imageAlt: 'A man standing before a moving train',
    },
    story: {
      chapter: 'THE FILM / 01', title: 'Fortune has more than one future.',
      body: 'The Gilded Age follows families, reformers, speculators, lawyers, and dreamers through a world convinced that the next fortune is only one decision away. This interactive adaptation gives 26 core characters seven decision points each: follow the 1873 novel, or open an original what-if branch.',
      quote: '“A name, a debt, a promise—every choice can redraw the life that follows.”',
      details: ['PUBLIC-DOMAIN SOURCE · THE GILDED AGE', '26 CHARACTERS · 182 DECISIONS', 'APPROX. 120 SEC · 720P'], imageAlt: 'A stylized editorial scene representing nineteenth-century travel',
    },
    demo: {
      chapter: 'LIVE SCENE / 02', title: 'Laura’s story waits for your decision.',
      body: 'This small source-derived scene is not a video loop. Make Laura’s first decision and see how the story snapshot changes.',
      sceneLabel: 'LAURA HAWKINS · NODE 01', prompt: 'After the steamboat explosion, no relatives can be found for the five-year-old girl. Should the Hawkins family take her home?',
      chooseLabel: 'WHAT DO YOU DO?', snapshotLabel: 'STORY SNAPSHOT', reset: 'Replay the scene',
      choices: [
        { id: 'hawkins-home', label: 'Bring her home with the Hawkins family', resultTitle: 'A new name begins.', resultBody: 'The original branch continues: Laura becomes a Hawkins daughter, with a family, a hidden history, and a future tied to the Tennessee land.', fact: 'branch = A · laura-hawkins-01' },
        { id: 'van-brant-name', label: 'Leave her registered for her birth parents', resultTitle: 'The Van Brunt name remains.', resultBody: 'An original adaptation branch opens: Laura grows toward a different identity, following records and family evidence rather than the Hawkins path.', fact: 'branch = B · laura-hawkins-01' },
      ],
    },
    how: {
      chapter: 'THE PROCESS / 03', title: 'From your portrait to a film that knows you.',
      steps: [
        { title: 'Choose your role', body: 'Select a character and complete a secure portrait authorization. Your image becomes a private asset reference—not a public upload.' },
        { title: 'Shape the narrative', body: 'Our story engine turns each choice into a persistent snapshot, so branches can rejoin without erasing what you did.' },
        { title: 'Watch and continue', body: 'Receive a signed playback link, then return for the next episode. Your viewing window lasts 90 days from delivery.' },
      ],
    },
    consent: {
      chapter: 'YOUR RIGHTS / 04', title: 'Your likeness stays yours.',
      body: 'Live Beyond uses explicit portrait consent and visible AI disclosure. Production checks authorization before any personalized shot is made.',
      points: ['Revoke consent to stop new production and signed playback', 'Portrait originals and biometric data are not stored on the application server', 'Every delivered film carries human-readable and machine-readable AI labels'],
      disclosure: 'AI-GENERATED CONTENT · CONSENT-GATED PRODUCTION', imageAlt: 'Silhouettes of passengers framed by train windows',
    },
    pricing: {
      chapter: 'MEMBERSHIP / 05', title: 'Begin free. Continue when the story pulls you back.',
      body: 'Simple monthly plans for personalized episodes. Unused episode allowances expire with each billing cycle.',
      plans: [
        { name: 'First episode', price: '$0', period: 'one time', description: 'Meet yourself inside The Gilded Age.', features: ['Approx. 120 seconds', '720p playback', '90-day viewing window'], cta: 'Start your free episode' },
        { name: 'Renew', price: '$19.99', period: '/ month', description: 'One new chapter every month.', features: ['1 personalized 1080p episode', 'Persistent story snapshots', '90-day viewing window'], cta: 'Choose Renew' },
        { name: 'Burst', price: '$59.99', period: '/ month', description: 'Three chapters for deeper branching.', features: ['3 personalized 1080p episodes', 'Persistent story snapshots', '90-day viewing window'], cta: 'Choose Burst' },
      ],
      note: 'Web subscriptions are processed through Stripe. No payment is required for the interactive concept scene on this page.',
    },
    faq: {
      chapter: 'QUESTIONS / 06', title: 'Before you enter.',
      items: [
        { q: 'Is Live Beyond a streaming video service?', a: 'It is an interactive film platform. You authorize a portrait for a character, make narrative choices, and receive personalized AI-generated episodes rather than passively watching a fixed cut.' },
        { q: 'Does the free scene require a portrait upload?', a: 'No. The concept scene on this landing page uses a prewritten interactive demo. A full personalized episode would require account verification and explicit portrait consent.' },
        { q: 'Can two choices lead to the same place?', a: 'Yes. Story branches can merge while preserving different facts in your snapshot, allowing the same location to carry a different emotional or narrative history.' },
        { q: 'What happens when I revoke portrait consent?', a: 'New personalized production is blocked, signed playback is stopped, cached access is invalidated, and upstream asset deletion is initiated according to the production workflow.' },
        { q: 'Which languages are available?', a: 'The landing experience is available in US English, Simplified Chinese, and US Spanish. English is the default; use the language control at the top of the page.' },
      ],
    },
    final: { kicker: 'YOUR CHARACTER IS WAITING', title: 'The next scene begins with you.', body: 'Choose a core character, authorize your portrait, and produce a personalized first episode on us.', cta: 'Start your free episode', note: 'No payment for the first episode. Portrait authorization is required.', planLabel: 'SELECTED PLAN' },
    footer: { tagline: 'PERSONALIZED STORIES. IRREVERSIBLE CHOICES.', terms: 'Terms of Use', privacy: 'Privacy Policy', legal: 'AI-GENERATED CONCEPT EXPERIENCE' },
  },
  'zh-CN': {
    htmlLang: 'zh-CN', path: '/zh-cn/', ogLocale: 'zh_CN', ogImage: '/media/og-zh.jpg',
    meta: {
      title: 'LIVE BEYOND｜Live your life. Live beyond.',
      description: 'Your life doesn\'t have to end at reality. 走进《The Gilded Age》互动改编，在 26 位核心人物与 182 个选择节点中，用肖像与决定推动属于你的分支。',
    },
    nav: { story: '电影', experience: '互动体验', how: '体验流程', pricing: '价格', faq: '常见问题', start: '免费开始' },
    menu: { open: '打开导航', close: '关闭导航', scenes: ['开场', '电影', '你的选择', '体验流程', '你的权利', '价格', '启程'] },
    hero: {
      kicker: '《THE GILDED AGE》互动文学改编',
      titleLines: ['你的面孔。', '你的选择。', '你的电影。'],
      synopsis: '走进《The Gilded Age》，选择 26 位核心人物之一，做出无法撤回的决定，让 1873 年原著之外的新分支围绕你展开。',
      cta: '免费开始首集', secondary: '进入故事',
      meta: ['首集免费', 'EN · 中文 · ES', 'AI 生成电影'], imageAlt: '一名男子站在行驶中的列车前',
    },
    story: {
      chapter: '电影 / 01', title: '财富，不止一种未来。',
      body: '《The Gilded Age》讲述家庭、改革者、投机者、律师与梦想家如何追逐下一次翻身机会。互动改编为 26 位核心人物分别设置七个选择节点：既忠于 1873 年公版小说，也展开原创的平行人生。',
      quote: '“一个名字、一笔债务、一句承诺——每个选择都可能重画此后的人生。”',
      details: ['公版原著 ·《THE GILDED AGE》', '26 位人物 · 182 个选择', '约 120 秒 · 720P'], imageAlt: '表现十九世纪旅行与时代命运的编辑式画面',
    },
    demo: {
      chapter: '实时场景 / 02', title: '劳拉的故事，等待你的决定。',
      body: '这不是循环播放的视频，而是一个源资料中的小场景。做出劳拉人生第一个节点中的选择，看看剧情快照如何改变。',
      sceneLabel: '劳拉·霍金斯 · 节点 01', prompt: '汽船爆炸后，五岁女孩的亲人仍然下落不明。你是否让霍金斯夫妇把她正式带回自己的家？',
      chooseLabel: '你会怎么做？', snapshotLabel: '剧情快照', reset: '重新体验场景',
      choices: [
        { id: 'hawkins-home', label: '随霍金斯夫妇回家', resultTitle: '新的姓氏，由此开始。', resultBody: '原著线继续：劳拉成为霍金斯家的女儿，获得家庭，也背负隐藏的身世与田纳西土地牵连的命运。', fact: 'branch = A · laura-hawkins-01' },
        { id: 'van-brant-name', label: '留下等待亲生父母', resultTitle: '范布伦特的名字被留下。', resultBody: '原创衍生线展开：劳拉沿不同的身份轨迹成长，依靠记录与证据寻找亲生家庭，而不是沿霍金斯家的路径前进。', fact: 'branch = B · laura-hawkins-01' },
      ],
    },
    how: {
      chapter: '体验流程 / 03', title: '从你的肖像，到一部认识你的电影。',
      steps: [
        { title: '选择角色', body: '选定角色并完成安全的肖像授权。你的照片会转化为私域素材引用，而不是公开展示的上传图片。' },
        { title: '推动剧情', body: '剧情引擎把每次选择写入持续保存的快照。即使分支重新汇合，你做过的事情也不会被抹去。' },
        { title: '观看并续拍', body: '通过签名播放地址观看成片，再回来继续下一集。每部成片自交付起可观看 90 天。' },
      ],
    },
    consent: {
      chapter: '你的权利 / 04', title: '你的肖像，始终属于你。',
      body: 'Live Beyond 采用明确的肖像授权和可见的 AI 标识。任何个性化镜头开始制作前，都必须通过授权检查。',
      points: ['撤回授权后，停止新的制作任务与签名播放', '应用服务器不保存人脸原图与生物特征', '每部交付影片都包含人可读与机器可读的 AI 标识'],
      disclosure: 'AI 生成内容 · 授权后制作', imageAlt: '列车车窗勾勒出的乘客剪影',
    },
    pricing: {
      chapter: '会员方案 / 05', title: '免费启程，在故事召唤你时继续。',
      body: '为个性化剧集提供简单的月度方案。未使用的集数额度不会结转到下一账期。',
      plans: [
        { name: '首集体验', price: '$0', period: '一次', description: '在《The Gilded Age》中遇见自己。', features: ['约 120 秒', '720p 播放', '90 天观看期'], cta: '免费开始首集' },
        { name: '续拍', price: '$19.99', period: '/ 月', description: '每月开启一个全新的章节。', features: ['每月 1 集个性化 1080p 剧集', '持续保存剧情快照', '90 天观看期'], cta: '选择续拍' },
        { name: '连拍', price: '$59.99', period: '/ 月', description: '每月三章，探索更深的分支。', features: ['每月 3 集个性化 1080p 剧集', '持续保存剧情快照', '90 天观看期'], cta: '选择连拍' },
      ],
      note: 'Web 订阅由 Stripe 处理。本页面的互动概念场景无需付款。',
    },
    faq: {
      chapter: '常见问题 / 06', title: '进入故事之前。',
      items: [
        { q: 'Live Beyond 是普通视频流媒体吗？', a: '不是。它是一个互动电影平台。你授权角色肖像、做出剧情选择，并获得个性化 AI 生成剧集，而不是被动观看同一个固定剪辑版本。' },
        { q: '免费场景需要上传肖像吗？', a: '不需要。本页面使用预先编写的互动演示。完整的个性化剧集则需要账户验证与明确的肖像授权。' },
        { q: '不同选择可以到达同一个地点吗？', a: '可以。分支能够重新汇合，同时保留快照中的不同事实，让同一个地点承载不同的情绪与剧情历史。' },
        { q: '撤回肖像授权后会发生什么？', a: '系统会阻止新的个性化制作，停止签发播放地址，使缓存访问失效，并按照制作流程发起上游素材删除。' },
        { q: '支持哪些语言？', a: '本页面支持美国英语、简体中文和美国西班牙语。默认使用英语，可通过页面顶部的语言控件切换。' },
      ],
    },
    final: { kicker: '你的角色正在等待', title: '下一场戏，由你开场。', body: '选择一位核心人物，完成肖像授权，即可免费制作你的个性化首集。', cta: '免费开始首集', note: '首集无需付款，但需要完成肖像授权。', planLabel: '已选方案' },
    footer: { tagline: '个性化故事，无法撤回的选择。', terms: '使用条款', privacy: '隐私政策', legal: 'AI 生成概念体验' },
  },
  'es-US': {
    htmlLang: 'es-US', path: '/es-us/', ogLocale: 'es_US', ogImage: '/media/og-es.jpg',
    meta: {
      title: 'LIVE BEYOND — Vive tu vida. Vive más allá.',
      description: "Your life doesn't have to end at reality. Entra en The Gilded Age: 26 personajes principales y 182 decisiones interactivas transformadas por tu retrato y tus elecciones.",
    },
    nav: { story: 'La película', experience: 'Experiencia', how: 'Cómo funciona', pricing: 'Precios', faq: 'Preguntas', start: 'Empezar gratis' },
    menu: { open: 'Abrir navegación', close: 'Cerrar navegación', scenes: ['Apertura', 'La película', 'Tu decisión', 'El proceso', 'Tus derechos', 'Precios', 'Comenzar'] },
    hero: {
      kicker: 'THE GILDED AGE · ADAPTACIÓN LITERARIA INTERACTIVA',
      titleLines: ['TU ROSTRO.', 'TUS DECISIONES.', 'TU PELÍCULA.'],
      synopsis: 'Entra en The Gilded Age. Elige uno de los 26 personajes principales, toma decisiones irreversibles y observa una nueva ramificación de la novela de 1873.',
      cta: 'Empieza tu episodio gratis', secondary: 'Entrar en la historia',
      meta: ['PRIMER EPISODIO GRATIS', 'EN · 中文 · ES', 'PELÍCULA GENERADA CON IA'], imageAlt: 'Un hombre de pie frente a un tren en movimiento',
    },
    story: {
      chapter: 'LA PELÍCULA / 01', title: 'La fortuna tiene más de un futuro.',
      body: 'The Gilded Age sigue a familias, reformistas, especuladores, abogados y soñadores convencidos de que la próxima fortuna está a una sola decisión. Esta adaptación ofrece siete decisiones para cada uno de los 26 personajes: sigue la novela de 1873 o abre una ramificación original.',
      quote: '«Un nombre, una deuda, una promesa: cada decisión puede dibujar una vida distinta».',
      details: ['FUENTE DE DOMINIO PÚBLICO · THE GILDED AGE', '26 PERSONAJES · 182 DECISIONES', 'APROX. 120 S · 720P'], imageAlt: 'Una escena editorial estilizada de viajes en el siglo XIX',
    },
    demo: {
      chapter: 'ESCENA EN VIVO / 02', title: 'La historia de Laura espera tu decisión.',
      body: 'Esta pequeña escena derivada de la fuente no es un video en bucle. Toma la primera decisión de Laura y observa cómo cambia la instantánea.',
      sceneLabel: 'LAURA HAWKINS · NODO 01', prompt: 'Tras la explosión del barco de vapor, no encuentran a los familiares de la niña de cinco años. ¿Deben los Hawkins llevarla a casa?',
      chooseLabel: '¿QUÉ HACES?', snapshotLabel: 'INSTANTÁNEA DE LA HISTORIA', reset: 'Repetir la escena',
      choices: [
        { id: 'hawkins-home', label: 'Llevarla a casa con los Hawkins', resultTitle: 'Comienza un nuevo nombre.', resultBody: 'La ramificación original continúa: Laura se convierte en hija de los Hawkins, con una familia, una historia oculta y un futuro unido a la tierra de Tennessee.', fact: 'branch = A · laura-hawkins-01' },
        { id: 'van-brant-name', label: 'Dejarla registrada para sus padres biológicos', resultTitle: 'El nombre Van Brunt permanece.', resultBody: 'Se abre una adaptación original: Laura crece hacia una identidad diferente, siguiendo registros y pruebas familiares en lugar del camino de los Hawkins.', fact: 'branch = B · laura-hawkins-01' },
      ],
    },
    how: {
      chapter: 'EL PROCESO / 03', title: 'De tu retrato a una película que te conoce.',
      steps: [
        { title: 'Elige tu personaje', body: 'Selecciona un personaje y completa una autorización segura de retrato. Tu imagen se convierte en una referencia privada, no en una carga pública.' },
        { title: 'Transforma la narrativa', body: 'Nuestro motor convierte cada decisión en una instantánea persistente, para que las ramas puedan reencontrarse sin borrar lo que hiciste.' },
        { title: 'Mira y continúa', body: 'Recibe un enlace de reproducción firmado y vuelve para el próximo episodio. Tu período de visualización dura 90 días desde la entrega.' },
      ],
    },
    consent: {
      chapter: 'TUS DERECHOS / 04', title: 'Tu imagen siempre te pertenece.',
      body: 'Live Beyond utiliza consentimiento explícito de retrato y una identificación visible de IA. La producción verifica la autorización antes de crear cualquier toma personalizada.',
      points: ['Revoca el consentimiento para detener nuevas producciones y la reproducción firmada', 'El servidor de la aplicación no almacena fotografías originales ni datos biométricos', 'Cada película incluye etiquetas de IA legibles para personas y máquinas'],
      disclosure: 'CONTENIDO GENERADO CON IA · PRODUCCIÓN CON CONSENTIMIENTO', imageAlt: 'Siluetas de pasajeros enmarcadas por las ventanillas del tren',
    },
    pricing: {
      chapter: 'MEMBRESÍA / 05', title: 'Empieza gratis. Continúa cuando la historia te llame.',
      body: 'Planes mensuales sencillos para episodios personalizados. Los episodios no utilizados vencen con cada ciclo de facturación.',
      plans: [
        { name: 'Primer episodio', price: '$0', period: 'una vez', description: 'Encuéntrate dentro de The Gilded Age.', features: ['Aproximadamente 120 segundos', 'Reproducción 720p', '90 días de visualización'], cta: 'Empieza tu episodio gratis' },
        { name: 'Renew', price: '$19.99', period: '/ mes', description: 'Un capítulo nuevo cada mes.', features: ['1 episodio personalizado 1080p', 'Instantáneas persistentes', '90 días de visualización'], cta: 'Elegir Renew' },
        { name: 'Burst', price: '$59.99', period: '/ mes', description: 'Tres capítulos para explorar más ramas.', features: ['3 episodios personalizados 1080p', 'Instantáneas persistentes', '90 días de visualización'], cta: 'Elegir Burst' },
      ],
      note: 'Las suscripciones web se procesan mediante Stripe. La escena conceptual interactiva de esta página no requiere pago.',
    },
    faq: {
      chapter: 'PREGUNTAS / 06', title: 'Antes de entrar.',
      items: [
        { q: '¿Live Beyond es un servicio de video en streaming?', a: 'Es una plataforma de cine interactivo. Autorizas un retrato para un personaje, tomas decisiones narrativas y recibes episodios personalizados generados con IA, en lugar de mirar pasivamente un montaje fijo.' },
        { q: '¿La escena gratuita requiere subir un retrato?', a: 'No. La escena conceptual de esta página utiliza una demostración interactiva preescrita. Un episodio completo personalizado requeriría verificación de la cuenta y consentimiento explícito de retrato.' },
        { q: '¿Dos decisiones pueden llevar al mismo lugar?', a: 'Sí. Las ramas pueden converger y conservar datos diferentes en tu instantánea, permitiendo que el mismo lugar tenga una historia emocional o narrativa distinta.' },
        { q: '¿Qué ocurre cuando revoco el consentimiento de retrato?', a: 'Se bloquea la nueva producción personalizada, se detiene la reproducción firmada, se invalida el acceso en caché y se inicia la eliminación de recursos upstream según el flujo de producción.' },
        { q: '¿Qué idiomas están disponibles?', a: 'La experiencia está disponible en inglés de EE. UU., chino simplificado y español de EE. UU. El inglés es el idioma predeterminado; usa el selector de idioma en la parte superior.' },
      ],
    },
    final: { kicker: 'TU PERSONAJE TE ESPERA', title: 'La próxima escena comienza contigo.', body: 'Elige un personaje principal, autoriza tu retrato y produce tu primer episodio personalizado gratis.', cta: 'Empieza tu episodio gratis', note: 'El primer episodio no requiere pago, pero sí autorización del retrato.', planLabel: 'PLAN SELECCIONADO' },
    footer: { tagline: 'HISTORIAS PERSONALIZADAS. DECISIONES IRREVERSIBLES.', terms: 'Términos de uso', privacy: 'Política de privacidad', legal: 'EXPERIENCIA CONCEPTUAL GENERADA CON IA' },
  },
}

export function localeFromPath(pathname: string): Locale {
  if (pathname.startsWith('/zh-cn')) return 'zh-CN'
  if (pathname.startsWith('/es-us')) return 'es-US'
  return 'en-US'
}
