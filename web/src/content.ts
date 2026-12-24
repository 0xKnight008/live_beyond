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
  footer: { tagline: string; terms: string; privacy: string; github: string; credits: string; legal: string }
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
      description: "Your life doesn't have to end at reality. Star in The Last Train, an interactive AI mystery shaped by your portrait and choices. Play the free concept scene.",
    },
    nav: { story: 'The film', experience: 'Experience', how: 'How it works', pricing: 'Pricing', faq: 'FAQ', start: 'Start free' },
    menu: { open: 'Open navigation', close: 'Close navigation', scenes: ['Opening', 'The film', 'Your choice', 'The process', 'Your rights', 'Pricing', 'Begin'] },
    hero: {
      kicker: 'AN ORIGINAL INTERACTIVE MYSTERY',
      titleLines: ['YOUR FACE.', 'YOUR CHOICES.', 'YOUR FILM.'],
      synopsis: 'Step aboard The Last Train. Become the lead, make irreversible choices, and watch a cinematic mystery unfold around you.',
      cta: 'Start your free episode', secondary: 'Enter the story',
      meta: ['FIRST EPISODE FREE', 'EN · 中文 · ES', 'AI-GENERATED FILM'], imageAlt: 'A night train approaching an empty platform',
    },
    story: {
      chapter: 'THE FILM / 01', title: 'The last train is already moving.',
      body: 'At 11:47 p.m., you board a train that should have left without you. A conductor recognizes your face. A stranger slips a note into your hand. Every passenger seems to remember a journey you never took.',
      quote: '“Some choices take you farther. Others bring you back to the same station—with a different past.”',
      details: ['ORIGINAL STORY · THE LAST TRAIN', 'MYSTERY · PERSONALIZED CINEMA', 'APPROX. 120 SEC · 720P'], imageAlt: 'A solitary passenger looking through a dark train window',
    },
    demo: {
      chapter: 'LIVE SCENE / 02', title: 'The story waits for your decision.',
      body: 'This is a small playable scene, not a video loop. Choose an action and see how your story snapshot changes.',
      sceneLabel: 'SCENE 03 · CARRIAGE 6', prompt: 'The lights go out. The note in your palm reads: “Do not let the conductor know you are here.”',
      chooseLabel: 'WHAT DO YOU DO?', snapshotLabel: 'STORY SNAPSHOT', reset: 'Replay the scene',
      choices: [
        { id: 'note', label: 'Read the note under your seat light', resultTitle: 'A second name appears.', resultBody: 'The ink rearranges itself. Your name is on the passenger list—dated tomorrow. The stranger across the aisle notices you reading.', fact: 'fact.note_read = true' },
        { id: 'conductor', label: 'Follow the conductor into the dark', resultTitle: 'The wrong carriage remembers you.', resultBody: 'Beyond the connecting door is the same carriage, but every seat is empty except yours. The conductor calls you by a childhood nickname.', fact: 'fact.followed_conductor = true' },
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
        { name: 'First episode', price: '$0', period: 'one time', description: 'Meet yourself inside The Last Train.', features: ['Approx. 120 seconds', '720p playback', '90-day viewing window'], cta: 'Play the free scene' },
        { name: 'Renew', price: '$19.99', period: '/ month', description: 'One new chapter every month.', features: ['1 personalized 1080p episode', 'Persistent story snapshots', '90-day viewing window'], cta: 'Choose Renew' },
        { name: 'Burst', price: '$59.99', period: '/ month', description: 'Three chapters for deeper branching.', features: ['3 personalized 1080p episodes', 'Persistent story snapshots', '90-day viewing window'], cta: 'Choose Burst' },
      ],
      note: 'Web subscriptions are processed through Stripe. No payment is required for the interactive concept scene on this page.',
    },
    faq: {
      chapter: 'QUESTIONS / 06', title: 'Before you board.',
      items: [
        { q: 'Is Live Beyond a streaming video service?', a: 'It is an interactive film platform. You authorize a portrait for a character, make narrative choices, and receive personalized AI-generated episodes rather than passively watching a fixed cut.' },
        { q: 'Does the free scene require a portrait upload?', a: 'No. The concept scene on this landing page uses a prewritten interactive demo. A full personalized episode would require account verification and explicit portrait consent.' },
        { q: 'Can two choices lead to the same place?', a: 'Yes. Story branches can merge while preserving different facts in your snapshot, allowing the same location to carry a different emotional or narrative history.' },
        { q: 'What happens when I revoke portrait consent?', a: 'New personalized production is blocked, signed playback is stopped, cached access is invalidated, and upstream asset deletion is initiated according to the production workflow.' },
        { q: 'Which languages are available?', a: 'The landing experience is available in US English, Simplified Chinese, and US Spanish. English is the default; use the language control at the top of the page.' },
      ],
    },
    final: { kicker: 'YOUR SEAT IS WAITING', title: 'The next scene begins with you.', body: 'Play the free concept scene and make the choice that changes your story snapshot.', cta: 'Play the free scene', note: 'No upload. No payment. Just one decision.', planLabel: 'SELECTED PLAN' },
    footer: { tagline: 'PERSONALIZED STORIES. IRREVERSIBLE CHOICES.', terms: 'Terms of Use', privacy: 'Privacy Policy', github: 'View project', credits: 'Imagery credits', legal: 'AI-GENERATED CONCEPT EXPERIENCE' },
  },
  'zh-CN': {
    htmlLang: 'zh-CN', path: '/zh-cn/', ogLocale: 'zh_CN', ogImage: '/media/og-zh.jpg',
    meta: {
      title: 'LIVE BEYOND｜Live your life. Live beyond.',
      description: 'Your life doesn\'t have to end at reality. 走进互动 AI 悬疑电影《末班列车》，用你的肖像与选择推动剧情，免费体验概念场景。',
    },
    nav: { story: '电影', experience: '互动体验', how: '体验流程', pricing: '价格', faq: '常见问题', start: '免费开始' },
    menu: { open: '打开导航', close: '关闭导航', scenes: ['开场', '电影', '你的选择', '体验流程', '你的权利', '价格', '启程'] },
    hero: {
      kicker: '原创互动悬疑电影',
      titleLines: ['你的面孔。', '你的选择。', '你的电影。'],
      synopsis: '登上《末班列车》，成为故事主角。做出无法撤回的选择，让一部悬疑电影围绕你展开。',
      cta: '免费开始首集', secondary: '进入故事',
      meta: ['首集免费', 'EN · 中文 · ES', 'AI 生成电影'], imageAlt: '夜色中，一列火车驶近空旷站台',
    },
    story: {
      chapter: '电影 / 01', title: '末班列车，已经启动。',
      body: '晚上 11:47，你登上一班本该已经离开的列车。列车长认出了你的脸，陌生人把一张纸条塞进你手里。每位乘客似乎都记得一段你从未经历过的旅程。',
      quote: '“有些选择带你走向远方，有些选择让你回到同一座车站——只是过去已经不同。”',
      details: ['原创故事 ·《末班列车》', '悬疑 · 个性化电影', '约 120 秒 · 720P'], imageAlt: '一位乘客独自望向漆黑的列车窗外',
    },
    demo: {
      chapter: '实时场景 / 02', title: '故事，等待你的决定。',
      body: '这不是循环播放的视频，而是一个可交互的小场景。选择行动，看看你的剧情快照如何改变。',
      sceneLabel: '场景 03 · 6 号车厢', prompt: '灯光骤然熄灭。你掌心的纸条写着：“别让列车长知道你在这里。”',
      chooseLabel: '你会怎么做？', snapshotLabel: '剧情快照', reset: '重新体验场景',
      choices: [
        { id: 'note', label: '借着座位灯读完纸条', resultTitle: '第二个名字浮现了。', resultBody: '墨迹重新排列。乘客名单上出现了你的名字——日期却是明天。过道对面的陌生人发现你正在阅读。', fact: 'fact.note_read = true' },
        { id: 'conductor', label: '跟随列车长走进黑暗', resultTitle: '错误的车厢，却记得你。', resultBody: '穿过连接门，眼前仍是同一节车厢，但除了你的座位，其余座位全都空着。列车长叫出了你童年时的昵称。', fact: 'fact.followed_conductor = true' },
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
        { name: '首集体验', price: '$0', period: '一次', description: '在《末班列车》中遇见自己。', features: ['约 120 秒', '720p 播放', '90 天观看期'], cta: '体验免费场景' },
        { name: '续拍', price: '$19.99', period: '/ 月', description: '每月开启一个全新的章节。', features: ['每月 1 集个性化 1080p 剧集', '持续保存剧情快照', '90 天观看期'], cta: '选择续拍' },
        { name: '连拍', price: '$59.99', period: '/ 月', description: '每月三章，探索更深的分支。', features: ['每月 3 集个性化 1080p 剧集', '持续保存剧情快照', '90 天观看期'], cta: '选择连拍' },
      ],
      note: 'Web 订阅由 Stripe 处理。本页面的互动概念场景无需付款。',
    },
    faq: {
      chapter: '常见问题 / 06', title: '登车之前。',
      items: [
        { q: 'Live Beyond 是普通视频流媒体吗？', a: '不是。它是一个互动电影平台。你授权角色肖像、做出剧情选择，并获得个性化 AI 生成剧集，而不是被动观看同一个固定剪辑版本。' },
        { q: '免费场景需要上传肖像吗？', a: '不需要。本页面使用预先编写的互动演示。完整的个性化剧集则需要账户验证与明确的肖像授权。' },
        { q: '不同选择可以到达同一个地点吗？', a: '可以。分支能够重新汇合，同时保留快照中的不同事实，让同一个地点承载不同的情绪与剧情历史。' },
        { q: '撤回肖像授权后会发生什么？', a: '系统会阻止新的个性化制作，停止签发播放地址，使缓存访问失效，并按照制作流程发起上游素材删除。' },
        { q: '支持哪些语言？', a: '本页面支持美国英语、简体中文和美国西班牙语。默认使用英语，可通过页面顶部的语言控件切换。' },
      ],
    },
    final: { kicker: '你的座位正在等待', title: '下一场戏，由你开场。', body: '体验免费概念场景，做出那个会改变剧情快照的选择。', cta: '体验免费场景', note: '无需上传，无需付款，只需一个决定。', planLabel: '已选方案' },
    footer: { tagline: '个性化故事，无法撤回的选择。', terms: '使用条款', privacy: '隐私政策', github: '查看项目', credits: '图片来源', legal: 'AI 生成概念体验' },
  },
  'es-US': {
    htmlLang: 'es-US', path: '/es-us/', ogLocale: 'es_US', ogImage: '/media/og-es.jpg',
    meta: {
      title: 'LIVE BEYOND — Vive tu vida. Vive más allá.',
      description: "Your life doesn't have to end at reality. Protagoniza The Last Train, un misterio interactivo de IA transformado por tu retrato y tus decisiones. Prueba la escena gratis.",
    },
    nav: { story: 'La película', experience: 'Experiencia', how: 'Cómo funciona', pricing: 'Precios', faq: 'Preguntas', start: 'Empezar gratis' },
    menu: { open: 'Abrir navegación', close: 'Cerrar navegación', scenes: ['Apertura', 'La película', 'Tu decisión', 'El proceso', 'Tus derechos', 'Precios', 'Comenzar'] },
    hero: {
      kicker: 'UN MISTERIO INTERACTIVO ORIGINAL',
      titleLines: ['TU ROSTRO.', 'TUS DECISIONES.', 'TU PELÍCULA.'],
      synopsis: 'Sube a The Last Train. Conviértete en protagonista, toma decisiones irreversibles y observa cómo un misterio cinematográfico se transforma a tu alrededor.',
      cta: 'Empieza tu episodio gratis', secondary: 'Entrar en la historia',
      meta: ['PRIMER EPISODIO GRATIS', 'EN · 中文 · ES', 'PELÍCULA GENERADA CON IA'], imageAlt: 'Un tren nocturno acercándose a un andén vacío',
    },
    story: {
      chapter: 'LA PELÍCULA / 01', title: 'El último tren ya está en marcha.',
      body: 'A las 11:47 p. m., subes a un tren que debería haber partido sin ti. El conductor reconoce tu rostro. Un desconocido deja una nota en tu mano. Todos los pasajeros parecen recordar un viaje que nunca hiciste.',
      quote: '«Algunas decisiones te llevan más lejos. Otras te devuelven a la misma estación, con un pasado diferente».',
      details: ['HISTORIA ORIGINAL · THE LAST TRAIN', 'MISTERIO · CINE PERSONALIZADO', 'APROX. 120 S · 720P'], imageAlt: 'Una pasajera solitaria mirando por la ventanilla oscura del tren',
    },
    demo: {
      chapter: 'ESCENA EN VIVO / 02', title: 'La historia espera tu decisión.',
      body: 'Esta es una pequeña escena interactiva, no un video en bucle. Elige una acción y observa cómo cambia la instantánea de tu historia.',
      sceneLabel: 'ESCENA 03 · VAGÓN 6', prompt: 'Las luces se apagan. La nota en tu mano dice: «No dejes que el conductor sepa que estás aquí».',
      chooseLabel: '¿QUÉ HACES?', snapshotLabel: 'INSTANTÁNEA DE LA HISTORIA', reset: 'Repetir la escena',
      choices: [
        { id: 'note', label: 'Leer la nota con la luz de tu asiento', resultTitle: 'Aparece un segundo nombre.', resultBody: 'La tinta se reorganiza. Tu nombre figura en la lista de pasajeros, con fecha de mañana. El desconocido del otro lado nota que estás leyendo.', fact: 'fact.note_read = true' },
        { id: 'conductor', label: 'Seguir al conductor hacia la oscuridad', resultTitle: 'El vagón equivocado te recuerda.', resultBody: 'Después de la puerta está el mismo vagón, pero todos los asientos están vacíos excepto el tuyo. El conductor te llama por tu apodo de la infancia.', fact: 'fact.followed_conductor = true' },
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
        { name: 'Primer episodio', price: '$0', period: 'una vez', description: 'Encuéntrate dentro de The Last Train.', features: ['Aproximadamente 120 segundos', 'Reproducción 720p', '90 días de visualización'], cta: 'Probar la escena gratis' },
        { name: 'Renew', price: '$19.99', period: '/ mes', description: 'Un capítulo nuevo cada mes.', features: ['1 episodio personalizado 1080p', 'Instantáneas persistentes', '90 días de visualización'], cta: 'Elegir Renew' },
        { name: 'Burst', price: '$59.99', period: '/ mes', description: 'Tres capítulos para explorar más ramas.', features: ['3 episodios personalizados 1080p', 'Instantáneas persistentes', '90 días de visualización'], cta: 'Elegir Burst' },
      ],
      note: 'Las suscripciones web se procesan mediante Stripe. La escena conceptual interactiva de esta página no requiere pago.',
    },
    faq: {
      chapter: 'PREGUNTAS / 06', title: 'Antes de subir.',
      items: [
        { q: '¿Live Beyond es un servicio de video en streaming?', a: 'Es una plataforma de cine interactivo. Autorizas un retrato para un personaje, tomas decisiones narrativas y recibes episodios personalizados generados con IA, en lugar de mirar pasivamente un montaje fijo.' },
        { q: '¿La escena gratuita requiere subir un retrato?', a: 'No. La escena conceptual de esta página utiliza una demostración interactiva preescrita. Un episodio completo personalizado requeriría verificación de la cuenta y consentimiento explícito de retrato.' },
        { q: '¿Dos decisiones pueden llevar al mismo lugar?', a: 'Sí. Las ramas pueden converger y conservar datos diferentes en tu instantánea, permitiendo que el mismo lugar tenga una historia emocional o narrativa distinta.' },
        { q: '¿Qué ocurre cuando revoco el consentimiento de retrato?', a: 'Se bloquea la nueva producción personalizada, se detiene la reproducción firmada, se invalida el acceso en caché y se inicia la eliminación de recursos upstream según el flujo de producción.' },
        { q: '¿Qué idiomas están disponibles?', a: 'La experiencia está disponible en inglés de EE. UU., chino simplificado y español de EE. UU. El inglés es el idioma predeterminado; usa el selector de idioma en la parte superior.' },
      ],
    },
    final: { kicker: 'TU ASIENTO TE ESPERA', title: 'La próxima escena comienza contigo.', body: 'Prueba la escena conceptual gratuita y toma la decisión que cambia la instantánea de tu historia.', cta: 'Probar la escena gratis', note: 'Sin cargas. Sin pagos. Solo una decisión.', planLabel: 'PLAN SELECCIONADO' },
    footer: { tagline: 'HISTORIAS PERSONALIZADAS. DECISIONES IRREVERSIBLES.', terms: 'Términos de uso', privacy: 'Política de privacidad', github: 'Ver proyecto', credits: 'Créditos de imágenes', legal: 'EXPERIENCIA CONCEPTUAL GENERADA CON IA' },
  },
}

export function localeFromPath(pathname: string): Locale {
  if (pathname.startsWith('/zh-cn')) return 'zh-CN'
  if (pathname.startsWith('/es-us')) return 'es-US'
  return 'en-US'
}
