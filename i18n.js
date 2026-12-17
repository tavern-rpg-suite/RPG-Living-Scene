import { en } from './locales/en.js';
import { ru } from './locales/ru.js';
import { settings } from './state.js';

export const LOCALES = { en, ru };
export const LANGUAGES = [
    { code: 'en', label: 'English' },
    { code: 'ru', label: 'Русский' }
];

export function t(key, vars) {
    const lang = settings.language === 'ru' ? 'ru' : 'en';
    const dict = LOCALES[lang] || LOCALES.en;
    let str = (dict && dict[key] !== undefined) ? dict[key] : (LOCALES.en[key] !== undefined ? LOCALES.en[key] : key);
    if (vars) for (const k in vars) str = str.split('{' + k + '}').join(vars[k]);
    return str;
}

export function genLang() { return settings.language === 'ru' ? 'Russian' : 'English'; }
