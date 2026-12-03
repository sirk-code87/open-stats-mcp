/**
 * Curated headline series. ONS free-text search ranks these poorly (a search
 * for "unemployment rate" does not put MGSX in its top five), so the common
 * questions are answered from this table first. Each CDID, dataset and title
 * was checked against /v1/search on 2026-12-03; test/aliases.live.test.ts
 * re-checks them.
 *
 * Watch the CPI/CPIH pair: L55O is the CPIH annual rate and D7G7 the CPI
 * annual rate. At least one published server swaps them.
 */
export interface SeriesAlias {
  cdid: string;
  dataset: string;
  name: string;
  /** Words people use for this series, matched against the query. */
  terms: string[];
  note?: string;
}

export const SERIES_ALIASES: readonly SeriesAlias[] = [
  {
    cdid: 'L55O',
    dataset: 'MM23',
    name: 'CPIH annual rate (%)',
    terms: ['cpih', 'inflation', 'headline inflation', 'consumer prices', 'owner occupiers housing', 'annual rate', '12 month'],
    note: "ONS's lead inflation measure; includes owner occupiers' housing costs.",
  },
  { cdid: 'L522', dataset: 'MM23', name: 'CPIH index (2015=100)', terms: ['cpih', 'index', 'consumer prices', 'price level'] },
  {
    cdid: 'D7G7',
    dataset: 'MM23',
    name: 'CPI annual rate (%)',
    terms: ['cpi', 'inflation', 'consumer prices', 'consumer price inflation', 'annual rate', '12 month', 'bank of england target'],
    note: 'The measure the Bank of England targets at 2%.',
  },
  { cdid: 'D7BT', dataset: 'MM23', name: 'CPI index (2015=100)', terms: ['cpi', 'index', 'consumer prices', 'price level'] },
  { cdid: 'CZBH', dataset: 'MM23', name: 'RPI annual rate (%)', terms: ['rpi', 'retail prices', 'inflation', 'annual rate', '12 month'] },
  { cdid: 'CHAW', dataset: 'MM23', name: 'RPI index (Jan 1987=100)', terms: ['rpi', 'retail prices', 'index'] },
  {
    cdid: 'MGSX',
    dataset: 'LMS',
    name: 'Unemployment rate, aged 16+ (%)',
    terms: ['unemployment', 'unemployment rate', 'jobless', 'labour market'],
    note: 'Headline rate; each value covers a rolling three-month period.',
  },
  { cdid: 'MGSC', dataset: 'LMS', name: 'Unemployed people, aged 16+ (thousands)', terms: ['unemployment', 'unemployed', 'level', 'number', 'jobless'] },
  { cdid: 'LF24', dataset: 'LMS', name: 'Employment rate, aged 16-64 (%)', terms: ['employment', 'employment rate', 'labour market'] },
  { cdid: 'MGRZ', dataset: 'LMS', name: 'People in employment, aged 16+ (thousands)', terms: ['employment', 'employed', 'level', 'number', 'jobs'] },
  { cdid: 'LF2S', dataset: 'LMS', name: 'Economic inactivity rate, aged 16-64 (%)', terms: ['inactivity', 'economic inactivity', 'inactive', 'labour market'] },
  {
    cdid: 'KAC3',
    dataset: 'LMS',
    name: 'Average weekly earnings growth, total pay (3-month average, year on year, %)',
    terms: ['earnings', 'wages', 'pay', 'pay growth', 'wage growth', 'total pay', 'awe'],
  },
  {
    cdid: 'KAI9',
    dataset: 'LMS',
    name: 'Average weekly earnings growth, regular pay (3-month average, year on year, %)',
    terms: ['earnings', 'wages', 'pay', 'pay growth', 'wage growth', 'regular pay', 'awe'],
  },
  { cdid: 'KAB9', dataset: 'LMS', name: 'Average weekly earnings, total pay (£)', terms: ['earnings', 'wages', 'pay', 'weekly earnings', 'level', 'awe'] },
  { cdid: 'AP2Y', dataset: 'LMS', name: 'Job vacancies (thousands)', terms: ['vacancies', 'job vacancies', 'labour market'] },
  { cdid: 'BCJD', dataset: 'UNEM', name: 'Claimant count (thousands)', terms: ['claimant count', 'claimants', 'benefits', 'unemployment'] },
  { cdid: 'DYDC', dataset: 'LMS', name: 'Workforce jobs (thousands)', terms: ['workforce jobs', 'jobs'] },
  { cdid: 'IHYQ', dataset: 'PN2', name: 'GDP growth, quarter on quarter (%)', terms: ['gdp', 'growth', 'economic growth', 'quarterly', 'quarter on quarter', 'recession'] },
  { cdid: 'IHYP', dataset: 'PN2', name: 'GDP growth, year on year (%)', terms: ['gdp', 'growth', 'economic growth', 'annual', 'year on year'] },
  { cdid: 'ABMI', dataset: 'PN2', name: 'GDP, chained volume measures (£m)', terms: ['gdp', 'output', 'level', 'size of economy'] },
  {
    cdid: 'ECYX',
    dataset: 'MGDP',
    name: 'Monthly GDP growth, month on month (%)',
    terms: ['gdp', 'monthly gdp', 'growth', 'month on month', 'monthly'],
    note: 'Gross value added, the basis of the monthly GDP estimate.',
  },
  { cdid: 'ECY2', dataset: 'MGDP', name: 'Monthly GDP index', terms: ['gdp', 'monthly gdp', 'index', 'monthly'] },
  { cdid: 'J5EK', dataset: 'DRSI', name: 'Retail sales volume index, incl. fuel', terms: ['retail sales', 'retail', 'shopping', 'consumer spending'] },
  { cdid: 'J5II', dataset: 'PUSF', name: 'Public sector net borrowing, excl. public sector banks (£m)', terms: ['borrowing', 'public sector net borrowing', 'deficit', 'psnb', 'public finances'] },
  { cdid: 'HF6X', dataset: 'PUSF', name: 'Public sector net debt, excl. public sector banks (% of GDP)', terms: ['debt', 'public sector net debt', 'national debt', 'psnd', 'public finances'] },
  { cdid: 'LZVB', dataset: 'PRDY', name: 'Output per hour worked (index)', terms: ['productivity', 'output per hour'] },
];

/**
 * Everyday words that never appear in ONS series titles, mapped to the words
 * that do. "food inflation" finds weights tables; "food cpi annual rate"
 * finds D7GK, CPI ANNUAL RATE 01.1 : FOOD.
 */
const TITLE_VOCABULARY: Record<string, string> = {
  inflation: 'cpi annual rate',
  wages: 'earnings',
  wage: 'earnings',
  pay: 'earnings',
  jobless: 'unemployment',
  joblessness: 'unemployment',
};

/** Rewrites a free-text query into ONS title vocabulary. */
export function toTitleVocabulary(query: string): string {
  return query
    .split(/\s+/)
    .map((word) => TITLE_VOCABULARY[word.toLowerCase()] ?? word)
    .join(' ');
}

const STOPWORDS =new Set(['the', 'a', 'an', 'of', 'in', 'uk', 'for', 'what', 'is', 'latest', 'current', 'rate', 'ons', 'today', 'now']);

export function tokens(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9£%]+/g, ' ')
    .split(' ')
    .filter((word) => word && !STOPWORDS.has(word))
    .map((word) => (word.length > 3 && word.endsWith('s') ? word.slice(0, -1) : word));
}

/**
 * Aliases whose name or terms contain every meaningful query word, best
 * matches first. "rate" is a stopword, so "unemployment rate" still matches
 * by "unemployment"; the series whose terms include the full phrase ranks
 * first.
 */
export function matchAliases(query: string): SeriesAlias[] {
  const words = tokens(query);
  if (words.length === 0) return [];
  const phrase = query.toLowerCase().trim();
  const scored: Array<{ alias: SeriesAlias; score: number }> = [];
  for (const alias of SERIES_ALIASES) {
    const haystack = new Set(tokens([alias.name, alias.cdid, ...alias.terms].join(' ')));
    if (!words.every((word) => haystack.has(word))) continue;
    let score = 1;
    if (alias.terms.includes(phrase)) score += 2;
    if (alias.terms[0] && phrase.includes(alias.terms[0])) score += 1;
    scored.push({ alias, score });
  }
  return scored.sort((a, b) => b.score - a.score).map((entry) => entry.alias);
}
