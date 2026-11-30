import i18next, { TFunction } from 'i18next';
import enUS from '../../../i18n/locales/en-US.json';
import zhCN from '../../../i18n/locales/zh-CN.json';
import esUS from '../../../i18n/locales/es-US.json';
import { DEFAULT_LOCALE, Locale, SUPPORTED_LOCALES } from '../../domain/enums';

const RESOURCES: Record<Locale, Record<string, string>> = {
  [Locale.EN_US]: enUS as Record<string, string>,
  [Locale.ZH_CN]: zhCN as Record<string, string>,
  [Locale.ES_US]: esUS as Record<string, string>,
};

let instance: typeof i18next | null = null;

async function getI18n(): Promise<typeof i18next> {
  if (instance) return instance;
  instance = i18next.createInstance();
  await instance.init({
    lng: DEFAULT_LOCALE,
    fallbackLng: Locale.EN_US,
    resources: Object.fromEntries(
      Object.entries(RESOURCES).map(([lng, dict]) => [lng, { translation: dict }]),
    ),
    interpolation: { escapeValue: false },
    returnNull: false,
  });
  return instance;
}

export class I18nService {
  private tCache: Partial<Record<Locale, TFunction>> = {};

  constructor(private readonly i18n: typeof i18next) {}

  static async create(): Promise<I18nService> {
    return new I18nService(await getI18n());
  }

  isSupported(locale: string): locale is Locale {
    return (SUPPORTED_LOCALES as string[]).includes(locale);
  }

  normalize(locale?: string | null): Locale {
    if (locale && this.isSupported(locale)) return locale;
    return DEFAULT_LOCALE;
  }

  t(locale: Locale, key: string, vars?: Record<string, string | number>): string {
    let fn = this.tCache[locale];
    if (!fn) {
      fn = this.i18n.getFixedT(locale);
      this.tCache[locale] = fn;
    }
    return fn(key, vars ?? {}) as string;
  }
}
