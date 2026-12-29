import { removeStrayBrackets } from './strayBrackets';

describe('removeStrayBrackets', () => {
  it('原文に【】がない場合、訳文の末尾に混ざった】【を取り除く', () => {
    const result = removeStrayBrackets(
      'ソ連崩壊後、キューバが直面した困難は北朝鮮よりはるかに深刻だった】【。',
      '苏联解体后古巴面临的困难远甚于朝鲜。'
    );

    expect(result.text).toBe(
      'ソ連崩壊後、キューバが直面した困難は北朝鮮よりはるかに深刻だった。'
    );
    expect(result.removed).toBe(true);
  });

  it('原文に【】がない場合、引用マーカー（【1†source】）を中身ごと取り除く', () => {
    const result = removeStrayBrackets(
      'これは本当です【1†source】。',
      '这是真的。'
    );

    expect(result.text).toBe('これは本当です。');
    expect(result.removed).toBe(true);
  });

  it('原文に【】がない場合、空の【】を取り除く', () => {
    const result = removeStrayBrackets('今日は晴れ【】です。', '今天是晴天。');

    expect(result.text).toBe('今日は晴れです。');
    expect(result.removed).toBe(true);
  });

  it('原文に【】がある場合、訳文の正当な【】は残す', () => {
    const result = removeStrayBrackets(
      '【お知らせ】明日はメンテナンスです。',
      '【通知】明天维护。'
    );

    expect(result.text).toBe('【お知らせ】明日はメンテナンスです。');
    expect(result.removed).toBe(false);
  });

  it('原文に【】がある場合でも、引用マーカーは取り除く', () => {
    const result = removeStrayBrackets(
      '【お知らせ】明日はメンテナンスです【3†source】。',
      '【通知】明天维护。'
    );

    expect(result.text).toBe('【お知らせ】明日はメンテナンスです。');
    expect(result.removed).toBe(true);
  });

  it('【】が含まれない訳文はそのまま返す', () => {
    const result = removeStrayBrackets('こんにちは', '你好');

    expect(result.text).toBe('こんにちは');
    expect(result.removed).toBe(false);
  });

  it('取り除いた後の前後の空白を削る', () => {
    const result = removeStrayBrackets('こんにちは 【', '你好');

    expect(result.text).toBe('こんにちは');
    expect(result.removed).toBe(true);
  });
});
