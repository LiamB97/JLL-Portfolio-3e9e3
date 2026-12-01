export const buyerLanguages = [
  {value: 'en', label: 'English', name: 'English'},
  {value: 'zh-CN', label: '简体中文', name: 'Simplified Chinese'},
  {value: 'zh-HK', label: '繁體中文', name: 'Traditional Chinese'},
  {value: 'tr', label: 'Türkçe', name: 'Turkish'},
  {value: 'ar', label: 'العربية', name: 'Arabic'},
] as const;

export type BuyerLanguage = typeof buyerLanguages[number]['value'];
export const listingLanguages = buyerLanguages.filter(language => language.value !== 'en');

export function isBuyerLanguage(value: unknown): value is BuyerLanguage {
  return buyerLanguages.some(language => language.value === value);
}

export function isListingLanguage(value: unknown): value is typeof listingLanguages[number]['value'] {
  return listingLanguages.some(language => language.value === value);
}

export const buyerLanguage = (value: unknown): BuyerLanguage => isBuyerLanguage(value) ? value : 'en';

export const collectionTitles: Record<BuyerLanguage, string> = {
  en: 'Homes picked for you', 'zh-CN': '为您精选的住宅', 'zh-HK': '為您精選的倫敦新盤',
  tr: 'Sizin için seçilen konutlar', ar: 'منازل اخترناها لك',
};
export const brochureTitles: Record<BuyerLanguage, string> = {
  en: 'Your London New Homes', 'zh-CN': '为您精选的伦敦新住宅', 'zh-HK': '倫敦新盤精選',
  tr: 'Londra’da sizin için seçilen yeni konutlar', ar: 'منازلك الجديدة في لندن',
};
