/**
 * LLMの訳文に紛れ込む【】を取り除く
 *
 * GPT系モデルはまれに、引用マーカー（例: 【1†source】）の名残のような
 * 【】を訳文に混ぜて返すことがある（例: 「深刻だった】【。」）。
 * 原文に【】がない場合、訳文の【】はモデル由来のノイズとみなして取り除く。
 * 原文に【】がある場合は正当な括弧の可能性があるため、引用マーカーだけを取り除く。
 */

// 【1†source】のような引用マーカー（†を含む【...】）
const CITATION_MARKER = /【[^【】]*†[^【】]*】/g;
const BRACKETS = /[【】]/g;
const HAS_BRACKET = /[【】]/;

export interface StrayBracketsResult {
  text: string;
  removed: boolean;
}

export function removeStrayBrackets(
  translated: string,
  original: string
): StrayBracketsResult {
  let text = translated.replace(CITATION_MARKER, '');

  if (!HAS_BRACKET.test(original)) {
    text = text.replace(BRACKETS, '');
  }

  if (text === translated) {
    return { text: translated, removed: false };
  }

  return { text: text.trim(), removed: true };
}
