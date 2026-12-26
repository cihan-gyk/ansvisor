import { describe, expect, it, vi } from 'vitest';

// The repeat key comes from topic-prompts-scale.js, which reads the database elsewhere.
vi.mock('../config/supabase.js', () => ({ default: {} }));

const { groupStage, keywordStage } = await import('./keyword-stages.js');

/** For each of the app's 13 languages: a how-to, a what-is, a comparison, a best-of, a price and "how much". */
const CASES = {
  en: {
    learn: ['how to choose the best running shoes', 'what is heel drop'],
    compare: ['trail vs road running shoes', 'hubspot alternatives', 'difference between a and b'],
    choose: [
      'best running shoes for flat feet',
      'what is the best tent',
      'running shoes price',
      'running shoes under 100',
      'how much do running shoes cost',
      'shoe repair near me',
    ],
  },
  tr: {
    learn: ['koşu ayakkabısı nasıl seçilir', 'topuk düşüşü nedir'],
    compare: ['asfalt ve patika ayakkabısı arasındaki fark', 'hubspot alternatifleri'],
    choose: ['en iyi koşu ayakkabısı', 'koşu ayakkabısı FİYATLARI', 'koşu ayakkabısı ne kadar'],
  },
  de: {
    learn: ['wie wählt man laufschuhe', 'was ist sprengung'],
    compare: ['laufschuhe vergleich', 'unterschied trail und straße'],
    choose: ['beste laufschuhe', 'laufschuhe günstig kaufen', 'wie viel kosten laufschuhe'],
  },
  es: {
    learn: ['cómo elegir zapatillas', 'qué es el drop'],
    compare: ['diferencias entre trail y asfalto', 'alternativas a hubspot'],
    choose: ['mejores zapatillas', 'zapatillas baratas', 'cuánto cuestan unas zapatillas'],
  },
  fr: {
    learn: ['comment choisir ses chaussures', "qu'est-ce que le drop"],
    compare: ['quelle est la différence entre trail et route', 'comparatif chaussures'],
    choose: ['meilleures chaussures', 'chaussures pas cher', 'combien coûtent des chaussures'],
  },
  it: {
    learn: ['come scegliere le scarpe', "cos'è il drop"],
    compare: ['differenza tra trail e strada', 'alternative a hubspot'],
    choose: ['migliori scarpe da corsa', 'scarpe prezzi', 'quanto costano le scarpe'],
  },
  nl: {
    learn: ['hoe kies je hardloopschoenen', 'wat is drop'],
    compare: ['verschil tussen trail en weg', 'hardloopschoenen vergelijken'],
    choose: ['beste hardloopschoenen', 'goedkope hardloopschoenen', 'hoeveel kosten schoenen'],
  },
  pl: {
    learn: ['jak wybrać buty do biegania', 'co to jest drop'],
    compare: ['różnica między trail a asfalt', 'porównanie butów'],
    choose: ['najlepsze buty do biegania', 'tanie buty', 'ile kosztują buty do biegania'],
  },
  'pt-BR': {
    learn: ['como escolher tênis', 'o que é drop'],
    compare: ['diferença entre trilha e asfalto', 'alternativas ao hubspot'],
    choose: ['melhores tênis de corrida', 'tênis preço', 'quanto custa um tênis'],
  },
  ar: {
    learn: ['كيف تختار حذاء الجري', 'ما هو الدروب'],
    compare: ['الفرق بين حذاء الجري والمشي', 'مقارنة أحذية'],
    choose: ['أفضل حذاء جري', 'أسعار أحذية الجري', 'كم سعر حذاء الجري'],
  },
  ja: {
    learn: ['ランニングシューズ 選び方', 'ドロップとは'],
    compare: ['トレイル ロード 違い', 'ランニングシューズ 比較'],
    choose: ['ランニングシューズ おすすめ', 'ランニングシューズ 価格', 'シューズ いくら'],
  },
  ko: {
    learn: ['러닝화 고르는 법', '드롭 뜻'],
    compare: ['트레일화 러닝화 차이', '러닝화 비교'],
    choose: ['러닝화 추천', '러닝화 가격', '러닝화 얼마'],
  },
  'zh-CN': {
    learn: ['如何选择跑鞋', '什么是落差'],
    compare: ['越野跑鞋和公路跑鞋的区别', '跑鞋对比'],
    choose: ['跑鞋推荐', '跑鞋价格', '跑鞋多少钱'],
  },
};

describe('keywordStage', () => {
  it('has words for each of the 13 languages the app speaks', () => {
    expect(Object.keys(CASES)).toHaveLength(13);
  });

  for (const [language, stages] of Object.entries(CASES)) {
    for (const [stage, keywords] of Object.entries(stages)) {
      it.each(keywords)(`${language} ${stage}: %s`, (keyword) => {
        expect(keywordStage(keyword, language)).toBe(stage);
      });
    }
  }

  it('reads English in any language, and an unlisted language in English alone', () => {
    expect(keywordStage('best running shoes', 'tr')).toBe('choose');
    expect(keywordStage('asics vs hoka', 'fi')).toBe('compare');
    expect(keywordStage('en iyi ayakkabı', 'fi')).toBe(null);
  });

  it('says nothing for a plain subject, or a word that only starts like a listed one', () => {
    for (const [text, language] of [
      ['trail running shoes', 'en'],
      ['under armour shoes', 'en'],
      ['bestway pool', 'en'],
      ['besteck set', 'de'],
      ['couteau de cuisine', 'fr'],
      ['compartir archivos', 'es'],
      ['', 'en'],
      ['!!!', 'en'],
    ]) {
      expect(keywordStage(text, language)).toBe(null);
    }
  });
});

describe('groupStage', () => {
  const kws = (...texts) => texts.map((text) => ({ text, volume: null }));

  it('takes the stage most of the keywords point to', () => {
    const group = kws('running shoes price', 'cheap running shoes', 'how to wash running shoes');
    expect(groupStage(group, { language: 'en' })).toBe('choose');
  });

  it('has none when the words say nothing, are split evenly, or too few say it', () => {
    expect(groupStage(kws('trail shoes', 'road shoes'), { language: 'en' })).toBe(null);
    expect(groupStage(kws('best shoes', 'how to run'), { language: 'en' })).toBe(null);
    const mostlyPlain = [...Array(9).fill('trail shoes'), 'best trail shoes'];
    expect(groupStage(kws(...mostlyPlain), { language: 'en' })).toBe(null);
    expect(groupStage([], { language: 'en' })).toBe(null);
  });

  it('keeps to the stages ticked: one is every group’s, one left out is left to the model', () => {
    const learn = kws('how to run', 'why run');
    expect(groupStage(learn, { language: 'en', stages: ['choose'] })).toBe('choose');
    expect(groupStage(learn, { language: 'en', stages: ['compare', 'choose'] })).toBe(null);
    expect(groupStage(learn, { language: 'en', stages: ['learn', 'choose'] })).toBe('learn');
  });
});
