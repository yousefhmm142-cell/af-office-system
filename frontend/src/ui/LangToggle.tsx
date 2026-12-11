import { lang, setLang, t } from '../lib/i18n'

/** ع / EN: switches the whole system's language and direction, and remembers the choice. */
export function LangToggle() {
  const next = lang === 'ar' ? 'en' : 'ar'
  return (
    <button type="button" className="icon-btn lang-toggle" onClick={() => setLang(next)} lang={next}
      aria-label={next === 'en' ? 'English' : 'العربية'} title={`${t('اللغة')}: ${next === 'en' ? 'English' : 'العربية'}`}>
      {next === 'en' ? 'EN' : 'ع'}
    </button>
  )
}
