/**
 * A keyword's funnel stage from its own words, with no model: "how to choose
 * running shoes" is someone learning, "trail vs road" someone comparing,
 * "running shoes price" someone choosing. A keyword group takes the stage
 * most of its keywords point to; one whose words say nothing has none, and
 * the model picks it as it writes the group's prompts
 * (keyword-import-job.js), in the same call.
 *
 * Words are listed for the 13 languages the app speaks. A keyword is read in
 * its import's language and in English, which every language's lists hold
 * some of; any other language is read in English alone.
 *
 * Pure: plain text in, a stage out.
 */

import { FUNNEL_STAGES } from './suggestion-funnel-stage.js';
import { promptRepeatKey } from './topic-prompts-scale.js';

/**
 * The share of a group's keywords that must point to its stage: fewer (one
 * "price" among fifty) say nothing about the group.
 */
export const MIN_STAGE_SHARE = 0.2;

/**
 * What tells a stage, tried in this order, the first match deciding:
 *
 *   - compare: "vs", "difference", "alternative";
 *   - howMuch: a price asked with a how-word ("how much"), before `how`;
 *   - how: how-tos and whys, learning even about the "best" of something;
 *   - choose: "best", "price", "buy", "near me";
 *   - what: "what is", which yields to choose: "what is the best tent" is
 *     someone choosing.
 */
const TIERS = [
  ['compare', 'compare'],
  ['howMuch', 'choose'],
  ['how', 'learn'],
  ['choose', 'choose'],
  ['what', 'learn'],
];

/**
 * Each language's words, comma separated. A `*` ends a word any way
 * ("prijs*"), `#` is a number ("under 100"). Written as people write them;
 * compiled folded, as the keywords are (promptRepeatKey).
 */
const WORDS = {
  en: {
    compare:
      'vs, versus, compare, compared, comparison*, difference*, alternative*, similar to, better than, which is better, pros and cons',
    howMuch: 'how much',
    how: 'how to, how do, how does, how can, how should, how long, how often, why, when to, guide, guides, tutorial*, tips, step by step, diy',
    choose:
      'best, top rated, top #, price*, pricing, cost, costs, cheap*, affordable, buy, buying, for sale, deal, deals, discount*, coupon*, near me, shop, shops, stores, order online, review, reviews, recommend*, under #, which',
    what: 'what is, what are, what s, what does, what causes, meaning, definition, examples, benefits, symptoms',
  },
  tr: {
    compare:
      'vs, karşılaştır*, kıyasla*, fark, farkı, farkları, arasındaki fark*, alternatif*, hangisi, yoksa',
    howMuch: 'ne kadar, kaç lira, kaç tl',
    how: 'nasıl, neden, niçin, niye, rehber*, ipuçları, ne zaman, dikkat edilmesi gereken*, püf nokta*',
    choose:
      'en iyi, en ucuz, en uygun, en kaliteli, en çok satan*, fiyat*, ucuz*, satın al*, satılık, indirim*, öneri*, tavsiye*, yorum, yorumlar, yorumları, yakınımda*, bana yakın, nereden alınır, nerede satılır, sipariş, hangi',
    what: 'nedir, nelerdir, ne demek, ne işe yarar, anlamı, faydaları, belirtileri, örnekleri',
  },
  de: {
    compare: 'vs, versus, vergleich*, unterschied*, alternative*, besser als, was ist besser',
    howMuch: 'wie viel*, wieviel*, wie teuer',
    how: 'wie, warum, wieso, weshalb, wann, anleitung*, tipps, ratgeber, selber machen, schritt für schritt',
    choose:
      'beste, besten, bester, bestes, bestellen, testsieger, top #, preis*, kosten, kostet, günstig*, billig*, kaufen, angebot*, rabatt*, in der nähe, empfehlung*, empfehlenswert*, unter #, bewertung*, erfahrungen, welche*',
    what: 'was ist, was sind, was bedeutet, was bringt, bedeutung, definition, beispiele, vorteile, symptome',
  },
  es: {
    compare:
      'vs, versus, comparar, comparación, comparativa*, comparativo*, diferencia*, alternativa*, mejor que',
    howMuch: 'cuánto, cuánto cuesta*, a cuánto',
    how: 'cómo, por qué, guía*, consejos, cuándo, tutorial*, paso a paso',
    choose:
      'mejor, mejores, precio*, coste*, costo, costos, barato*, barata*, comprar, oferta*, descuento*, cerca de mí, recomenda*, recomienda*, opiniones, reseñas, menos de #, cuál, cuáles, tienda*, dónde comprar',
    what: 'qué es, qué son, qué significa, significado, definición, para qué sirve*, beneficios, síntomas, ejemplos',
  },
  fr: {
    compare:
      'vs, versus, comparer, comparaison*, comparatif*, différence*, alternative*, mieux que',
    howMuch: 'combien, quel prix, à quel prix',
    how: 'comment, pourquoi, guide*, conseils, astuces, tuto, tutoriel*, quand, étape par étape',
    choose:
      'meilleur*, prix, tarif*, coût, coûts, coûte, pas cher*, acheter, achat, promo*, soldes, réduction*, près de chez moi, à proximité, autour de moi, avis, recommand*, moins de #, top #, quel, quelle, quels, quelles, où acheter',
    what: "c'est quoi, qu'est ce que, qu'est ce qu, définition, signification, que signifie, à quoi sert, bienfaits, symptômes, exemple, exemples",
  },
  it: {
    compare: 'vs, versus, confront*, differenz*, alternativ*, meglio di',
    howMuch: 'quanto, quanto costa*',
    how: 'come, perché, guida a, guida all*, guida per, consigli, quando, tutorial*, passo dopo passo',
    choose:
      'miglior, migliore, migliori, prezzo, prezzi, costo, costi, costa, economico, economica, economici, economiche, comprare, acquist*, offert*, scont*, vicino a me, consigliat*, recensioni, opinioni, sotto i #, meno di #, quale, quali, dove comprare',
    what: "cos'è, cosa è, cosa sono, cosa significa, significato, definizione, a cosa serve*, benefici, sintomi, esempi",
  },
  nl: {
    compare: 'vs, versus, vergelijk*, verschil*, alternatie*, beter dan, wat is beter',
    howMuch: 'hoeveel, hoe duur',
    how: 'hoe, waarom, tips, handleiding, stappenplan, wanneer, stap voor stap',
    choose:
      'beste, top #, prijs, prijzen, kosten, kost, goedkoop*, goedkope*, kopen, aanbieding*, korting*, in de buurt, aanbevolen, aanrader*, review, reviews, ervaringen, onder #, onder de #, welke, bestellen',
    what: 'wat is, wat zijn, wat betekent, betekenis, definitie, voorbeelden, voordelen, symptomen',
  },
  pl: {
    compare: 'vs, versus, kontra, porówna*, różnic*, alternatyw*, lepszy niż, co lepsze',
    howMuch: 'ile, ile kosztuje*, ile kosztują',
    how: 'jak, dlaczego, czemu, poradnik*, porady, kiedy, krok po kroku',
    choose:
      'najleps*, cena, ceny, cenie, cennik*, tani, tanie, tania, tanio, najtańsz*, kup, kupić, kupno, promocj*, zniżk*, blisko mnie, w pobliżu, polecan*, opinie, ranking*, do # zł, który, która, które, jaki, jaka, jakie, sklep*',
    what: 'co to jest, co to, czym jest, czym są, co oznacza, znaczenie, definicja, do czego służy, objawy, korzyści, przykłady',
  },
  pt: {
    compare:
      'vs, versus, comparar, comparação, comparativo*, diferença*, alternativa*, melhor que, melhor do que',
    howMuch: 'quanto, quanto custa*',
    how: 'como, por que, porque, guia*, dicas, quando, tutorial, tutoriais, passo a passo',
    choose:
      'melhor, melhores, preço*, custo, custos, barato*, barata*, comprar, oferta*, desconto*, promoção, promoções, perto de mim, recomenda*, avaliação, avaliações, opiniões, até #, menos de #, qual, quais, loja*, onde comprar',
    what: 'o que é, o que são, o que significa, significado, definição, para que serve*, benefícios, sintomas, exemplos',
  },
  ar: {
    compare: 'مقارنة, مقارنه, الفرق, فرق, بديل, بدائل, مقابل',
    howMuch: 'كم, بكم',
    how: 'كيف, كيفية, لماذا, طريقة, طرق, نصائح, دليل, متى, خطوات',
    choose:
      'أفضل, أحسن, سعر, السعر, أسعار, الأسعار, تكلفة, رخيص*, أرخص, شراء, اشتري, عروض, خصم, خصومات, بالقرب مني, قريب مني, تقييم*, مراجعة, مراجعات, توصيات, أقل من #, متجر',
    what: 'ما هو, ما هي, ماهو, ماهي, معنى, تعريف, فوائد, أعراض, أمثلة',
  },
  // Written without spaces between words: found anywhere in the keyword.
  ja: {
    compare: '比較, 違い, 代替, 代わり, どっち, どちら',
    howMuch: 'いくら',
    how: '方法, やり方, 仕方, 選び方, 使い方, 作り方, 手順, なぜ, コツ, どうやって, どうすれば, ガイド',
    choose:
      'おすすめ, オススメ, お勧め, ランキング, 人気, 価格, 値段, 料金, 費用, 安い, 格安, 最安, 購入, 買う, 通販, セール, 口コミ, レビュー, 評判, 近く',
    what: 'とは, 意味, 定義, 効果, 症状, メリット',
  },
  ko: {
    compare: '비교, 차이, 대안, 대체',
    howMuch: '얼마',
    how: '방법, 하는법, 고르는법, 사용법, 어떻게, 이유, 가이드',
    choose:
      '추천, 순위, 인기, 베스트, 가격, 비용, 저렴, 최저가, 가성비, 구매, 구입, 할인, 후기, 리뷰, 근처',
    what: '무엇, 의미, 뜻, 효과, 증상, 장점',
  },
  zh: {
    compare: '对比, 比较, 区别, 差别, 不同, 替代, 哪个好, 还是',
    howMuch: '多少钱, 怎么卖',
    how: '怎么, 如何, 怎样, 为什么, 方法, 教程, 攻略, 技巧, 指南, 步骤',
    choose:
      '最好, 推荐, 价格, 报价, 费用, 便宜, 购买, 哪里买, 排行, 排名, 十大, 优惠, 折扣, 附近, 测评, 评测, 性价比',
    what: '什么是, 是什么, 意思, 定义, 含义, 好处, 症状, 作用',
  },
};

/** The languages whose keywords are read without word breaks. */
const UNSPACED = new Set(['ja', 'ko', 'zh']);

/** One listed word as a pattern over a folded keyword. */
function wordPattern(word) {
  return word
    .split(/\s+/)
    .map((part) => {
      if (part === '#') return '\\p{N}+';
      const open = part.endsWith('*');
      return `${promptRepeatKey(part)}${open ? '[\\p{L}\\p{N}]*' : ''}`;
    })
    .join(' ');
}

/** A language's lists compiled, a pattern a tier. */
function compile(code) {
  const lists = WORDS[code];
  const unspaced = UNSPACED.has(code);
  return Object.fromEntries(
    Object.entries(lists).map(([tier, list]) => {
      const words = list.split(',').map((w) => w.trim());
      const pattern = unspaced
        ? new RegExp(words.map((w) => promptRepeatKey(w)).join('|'), 'u')
        : new RegExp(`(?:^| )(?:${words.map(wordPattern).join('|')})(?= |$)`, 'u');
      return [tier, (key) => pattern.test(unspaced ? key.replaceAll(' ', '') : key)];
    }),
  );
}

const compiled = new Map();
const matchersOf = (code) => {
  if (!compiled.has(code)) compiled.set(code, compile(code));
  return compiled.get(code);
};

/** The word lists a keyword in `language` is read by: its own, and English. */
function listsFor(language) {
  const base = String(language ?? '')
    .toLowerCase()
    .split(/[-_]/)[0];
  return base !== 'en' && WORDS[base] ? [matchersOf(base), matchersOf('en')] : [matchersOf('en')];
}

/** The stage a keyword's words point to; null when they say nothing. */
export function keywordStage(text, language) {
  const key = promptRepeatKey(text);
  if (!key) return null;
  const lists = listsFor(language);
  for (const [tier, stage] of TIERS) if (lists.some((l) => l[tier](key))) return stage;
  return null;
}

/**
 * A group's stage: the one most of its keywords point to, when at least
 * MIN_STAGE_SHARE of them do and no other has as many. `stages`: the ones
 * the person ticked; a single one is every group's, and a group pointing to
 * one they left out has none, so the model picks among theirs.
 */
export function groupStage(keywords, { language, stages = FUNNEL_STAGES } = {}) {
  if (stages.length === 1) return stages[0];
  const votes = new Map();
  for (const k of keywords ?? []) {
    const stage = keywordStage(k.text, language);
    if (stage) votes.set(stage, (votes.get(stage) ?? 0) + 1);
  }
  const [first, second] = [...votes.entries()].sort((a, b) => b[1] - a[1]);
  if (!first || first[1] === second?.[1]) return null;
  if (first[1] < keywords.length * MIN_STAGE_SHARE) return null;
  return stages.includes(first[0]) ? first[0] : null;
}
