import { AiGatewayClient } from './aiGatewayClient';
import { TranslationError } from '../utils/errors';
import { ErrorCode } from '../types';
import logger from '../utils/logger';

// fetch のモック
global.fetch = jest.fn();

// fetchに渡されたリクエストボディを型付きで取り出すヘルパー
interface ChatRequestBody {
  model: string;
  messages: { role: string; content: string }[];
  temperature?: number;
  max_tokens?: number;
}

function getRequestBody(callIndex: number): ChatRequestBody {
  const calls = (global.fetch as jest.Mock).mock.calls as [
    string,
    { body: string },
  ][];
  return JSON.parse(calls[callIndex][1].body) as ChatRequestBody;
}

// fetchに渡されたURLを型付きで取り出すヘルパー
function getRequestUrl(callIndex: number): string {
  const calls = (global.fetch as jest.Mock).mock.calls as [string, unknown][];
  return calls[callIndex][0];
}

describe('AiGatewayClient', () => {
  let client: AiGatewayClient;
  const mockApiKey = 'test-api-key';
  const mockBaseUrl = 'https://ai-gateway.vercel.sh/v1';
  const mockEndpoint = 'https://ai-gateway.vercel.sh/v1/chat/completions';
  const mockModel = 'openai/gpt-5.4-mini';

  beforeEach(() => {
    client = new AiGatewayClient(mockApiKey, mockBaseUrl, mockModel);
    jest.clearAllMocks();

    // sleep関数をモック化（即座に解決させる）
    // sleepはprivateのため、テスト用に内部メソッドの型として参照する
    type AiGatewayClientInternals = { sleep(ms: number): Promise<void> };
    jest
      .spyOn(client as unknown as AiGatewayClientInternals, 'sleep')
      .mockResolvedValue(undefined);
  });

  describe('接続先', () => {
    const okResponse = {
      ok: true,
      status: 200,
      json: (): Promise<unknown> =>
        Promise.resolve({ choices: [{ message: { content: '你好' } }] }),
    };

    it('base_urlに/chat/completionsを付けたURLへ送る', async () => {
      (global.fetch as jest.Mock).mockResolvedValueOnce(okResponse);

      await client.translate('こんにちは', 'ja', 'zh');

      expect(getRequestUrl(0)).toBe(
        'https://ai-gateway.vercel.sh/v1/chat/completions'
      );
    });

    it('base_url末尾のスラッシュを重複させない', async () => {
      const slashClient = new AiGatewayClient(
        mockApiKey,
        'https://ai-gateway.vercel.sh/v1/',
        mockModel
      );
      (global.fetch as jest.Mock).mockResolvedValueOnce(okResponse);

      await slashClient.translate('こんにちは', 'ja', 'zh');

      expect(getRequestUrl(0)).toBe(
        'https://ai-gateway.vercel.sh/v1/chat/completions'
      );
    });

    it('言語検出も同じURLへ送る', async () => {
      (global.fetch as jest.Mock).mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ choices: [{ message: { content: 'ja' } }] }),
      });

      await client.detectLanguage('こんにちは');

      expect(getRequestUrl(0)).toBe(
        'https://ai-gateway.vercel.sh/v1/chat/completions'
      );
    });
  });

  describe('成功ケース', () => {
    it('正常な翻訳リクエストが成功する', async () => {
      const mockResponse = {
        choices: [
          {
            message: {
              content: '你好',
            },
          },
        ],
      };

      (global.fetch as jest.Mock).mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockResponse),
      });

      const result = await client.translate('こんにちは', 'ja', 'zh');

      expect(result).toBe('你好');
      expect(global.fetch).toHaveBeenCalledTimes(1);
      expect(global.fetch).toHaveBeenCalledWith(
        mockEndpoint,
        expect.objectContaining({
          method: 'POST',
          headers: expect.objectContaining({
            'Content-Type': 'application/json',
            Authorization: `Bearer ${mockApiKey}`,
          }) as Record<string, string>,
        })
      );
    });

    it('プロンプトに言語情報と重要なルールが含まれる', async () => {
      const mockResponse = {
        choices: [{ message: { content: 'Hello' } }],
      };

      (global.fetch as jest.Mock).mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockResponse),
      });

      await client.translate('こんにちは', 'ja', 'en');

      const body = getRequestBody(0);

      expect(body.messages[0].content).toContain('Japanese');
      expect(body.messages[0].content).toContain('English');
      expect(body.messages[0].content).toContain('こんにちは');
      expect(body.messages[0].content).toContain('IMPORTANT RULES');
      expect(body.messages[0].content).toContain('do NOT return the original text');
    });

    it('辞書ヒント付きの翻訳が成功する', async () => {
      const mockResponse = {
        choices: [
          {
            message: {
              content: 'カラピチューは強い',
            },
          },
        ],
      };

      (global.fetch as jest.Mock).mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockResponse),
      });

      const dictionaryHint = 'Use these translations for specific terms:\n- 卡拉彼丘 → カラピチュー';

      const result = await client.translate('卡拉彼丘很强', 'zh', 'ja', dictionaryHint);

      expect(result).toBe('カラピチューは強い');

      const body = getRequestBody(0);

      // プロンプトに辞書ヒントが含まれているか確認
      expect(body.messages[0].content).toContain(dictionaryHint);
      expect(body.messages[0].content).toContain('卡拉彼丘');
      expect(body.messages[0].content).toContain('カラピチュー');
    });

    it('辞書ヒントなしでも動作する', async () => {
      const mockResponse = {
        choices: [{ message: { content: '你好' } }],
      };

      (global.fetch as jest.Mock).mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockResponse),
      });

      const result = await client.translate('こんにちは', 'ja', 'zh');

      expect(result).toBe('你好');

      const body = getRequestBody(0);

      // 辞書関連の内容がプロンプトに含まれていないことを確認
      expect(body.messages[0].content).not.toContain('Use these translations');
    });
  });

  describe('エラーハンドリング', () => {
    it('401エラーでAUTH_ERRORを投げる', async () => {
      (global.fetch as jest.Mock).mockResolvedValue({
        ok: false,
        status: 401,
        statusText: 'Unauthorized',
        text: () => Promise.resolve('Invalid API key'),
        headers: {
          get: () => null,
        },
      });

      try {
        await client.translate('test', 'ja', 'zh');
        fail('Expected TranslationError to be thrown');
      } catch (error) {
        expect(error).toBeInstanceOf(TranslationError);
        expect((error as TranslationError).code).toBe(ErrorCode.AUTH_ERROR);
      }

      // 認証エラーはリトライしないので1回のみ
      expect(global.fetch).toHaveBeenCalledTimes(1);
    });

    it('429エラーでRATE_LIMITを投げる（リトライ後）', async () => {
      // 429エラーを4回連続で返す（初回 + 3回リトライ）
      (global.fetch as jest.Mock).mockResolvedValue({
        ok: false,
        status: 429,
        statusText: 'Too Many Requests',
        text: () => Promise.resolve('Rate limit exceeded'),
        headers: {
          get: (name: string) => (name === 'Retry-After' ? '5' : null),
        },
      });

      try {
        await client.translate('test', 'ja', 'zh');
        fail('Expected TranslationError to be thrown');
      } catch (error) {
        expect(error).toBeInstanceOf(TranslationError);
        expect((error as TranslationError).code).toBe(ErrorCode.RATE_LIMIT);
      }

      // 429エラーはリトライするので、初回 + 3回リトライ = 4回
      expect(global.fetch).toHaveBeenCalledTimes(4);
    });

    it('500エラーでNETWORK_ERRORを投げる', async () => {
      // 初回+3回リトライ=4回全て500エラーを返す
      (global.fetch as jest.Mock).mockResolvedValue({
        ok: false,
        status: 500,
        statusText: 'Internal Server Error',
        text: () => Promise.resolve('Server error'),
        headers: {
          get: () => null,
        },
      });

      try {
        await client.translate('test', 'ja', 'zh');
        fail('Expected TranslationError to be thrown');
      } catch (error) {
        expect(error).toBeInstanceOf(TranslationError);
        expect((error as TranslationError).code).toBe(ErrorCode.NETWORK_ERROR);
      }
    });

    it('ネットワークエラーでNETWORK_ERRORを投げる', async () => {
      (global.fetch as jest.Mock).mockRejectedValueOnce(
        new Error('Network failure')
      );

      try {
        await client.translate('test', 'ja', 'zh');
        fail('Expected TranslationError to be thrown');
      } catch (error) {
        expect(error).toBeInstanceOf(TranslationError);
        expect((error as TranslationError).code).toBe(ErrorCode.NETWORK_ERROR);
      }
    });

    it('不正なレスポンス形式でAPI_ERRORを投げる', async () => {
      (global.fetch as jest.Mock).mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve(({ invalid: 'response' })),
      });

      try {
        await client.translate('test', 'ja', 'zh');
        fail('Expected TranslationError to be thrown');
      } catch (error) {
        expect(error).toBeInstanceOf(TranslationError);
        expect((error as TranslationError).code).toBe(ErrorCode.API_ERROR);
      }
    });
  });

  describe('リトライ機能', () => {
    it('500エラーで最大3回リトライする', async () => {
      (global.fetch as jest.Mock)
        .mockResolvedValueOnce({
          ok: false,
          status: 500,
          statusText: 'Internal Server Error',
          text: () => Promise.resolve('Error'),
          headers: {
            get: () => null,
          },
        })
        .mockResolvedValueOnce({
          ok: false,
          status: 500,
          statusText: 'Internal Server Error',
          text: () => Promise.resolve('Error'),
          headers: {
            get: () => null,
          },
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: () => Promise.resolve(({ choices: [{ message: { content: '成功了' } }] })), // 中国語で成功
        });

      const result = await client.translate('テスト', 'ja', 'zh');

      expect(result).toBe('成功了');
      expect(global.fetch).toHaveBeenCalledTimes(3);
    });

    it('3回リトライしても失敗したらエラーを投げる', async () => {
      (global.fetch as jest.Mock).mockResolvedValue({
        ok: false,
        status: 500,
        statusText: 'Internal Server Error',
        text: () => Promise.resolve('Persistent error'),
        headers: {
          get: () => null,
        },
      });

      await expect(
        client.translate('test', 'ja', 'zh')
      ).rejects.toThrow(TranslationError);

      // 初回 + 3回リトライ = 4回
      expect(global.fetch).toHaveBeenCalledTimes(4);
    });

    it('429エラーはRetry-Afterヘッダーを尊重してリトライする', async () => {
      // 最初の2回は429、3回目は成功
      (global.fetch as jest.Mock)
        .mockResolvedValueOnce({
          ok: false,
          status: 429,
          statusText: 'Too Many Requests',
          text: () => Promise.resolve('Rate limit'),
          headers: {
            get: (name: string) => (name === 'Retry-After' ? '1' : null),
          },
        })
        .mockResolvedValueOnce({
          ok: false,
          status: 429,
          statusText: 'Too Many Requests',
          text: () => Promise.resolve('Rate limit'),
          headers: {
            get: (name: string) => (name === 'Retry-After' ? '2' : null),
          },
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: () => Promise.resolve(({ choices: [{ message: { content: '成功了' } }] })), // 中国語で成功
        });

      const result = await client.translate('テスト', 'ja', 'zh');

      expect(result).toBe('成功了');
      // 初回 + 2回リトライ = 3回
      expect(global.fetch).toHaveBeenCalledTimes(3);
    });
  });

  describe('検証エラー時のリトライ', () => {
    it('検証エラーが発生した場合、プロンプトを変えて最大2回リトライする', async () => {
      // 1回目: 検証失敗（元テキストと同じ）
      // 2回目: 検証失敗（元テキストと同じ）
      // 3回目: 成功
      (global.fetch as jest.Mock)
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: () => Promise.resolve(({ choices: [{ message: { content: '你好世界' } }] })),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: () => Promise.resolve(({ choices: [{ message: { content: '你好世界' } }] })),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: () => Promise.resolve(({ choices: [{ message: { content: 'こんにちは世界' } }] })),
        });

      const result = await client.translate('你好世界', 'zh', 'ja');

      expect(result).toBe('こんにちは世界');
      // 1回目（通常プロンプト） + 2回目（強化プロンプト） + 3回目（成功） = 3回
      expect(global.fetch).toHaveBeenCalledTimes(3);
    });

    it('検証エラーで2回リトライしても失敗した場合はエラーを投げる', async () => {
      // 4回とも検証失敗（maxRetries=3なので、初回+3回リトライ=4回）
      (global.fetch as jest.Mock)
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: () => Promise.resolve(({ choices: [{ message: { content: '你好世界' } }] })),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: () => Promise.resolve(({ choices: [{ message: { content: '你好世界' } }] })),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: () => Promise.resolve(({ choices: [{ message: { content: '你好世界' } }] })),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: () => Promise.resolve(({ choices: [{ message: { content: '你好世界' } }] })),
        });

      await expect(
        client.translate('你好世界', 'zh', 'ja')
      ).rejects.toThrow('Translation failed: output is identical to input');

      // 最大4回試行（初回 + 3回リトライ）
      expect(global.fetch).toHaveBeenCalledTimes(4);
    });

    it('1回目で成功した場合はリトライしない', async () => {
      (global.fetch as jest.Mock).mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve(({ choices: [{ message: { content: 'こんにちは世界' } }] })),
      });

      const result = await client.translate('你好世界', 'zh', 'ja');

      expect(result).toBe('こんにちは世界');
      expect(global.fetch).toHaveBeenCalledTimes(1);
    });
  });

  describe('プロンプトバリエーション', () => {
    it('2回目のリトライ時には強化プロンプトが使用される', async () => {
      // 1回目: 検証失敗
      // 2回目: 成功
      (global.fetch as jest.Mock)
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: () => Promise.resolve(({ choices: [{ message: { content: '你好世界' } }] })),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: () => Promise.resolve(({ choices: [{ message: { content: 'こんにちは世界' } }] })),
        });

      const result = await client.translate('你好世界', 'zh', 'ja');

      expect(result).toBe('こんにちは世界');
      expect(global.fetch).toHaveBeenCalledTimes(2);

      // 2回目のプロンプトには"STRICT REQUIREMENTS"が含まれている
      const secondBody = getRequestBody(1);
      expect(secondBody.messages[0].content).toContain('STRICT REQUIREMENTS');
    });

    it('ネットワークエラーのリトライでは通常プロンプトを使い続ける', async () => {
      // 1回目: ネットワークエラー
      // 2回目: 成功
      (global.fetch as jest.Mock)
        .mockRejectedValueOnce(new Error('Network error'))
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: () => Promise.resolve(({ choices: [{ message: { content: 'こんにちは世界' } }] })),
        });

      const result = await client.translate('你好世界', 'zh', 'ja');

      expect(result).toBe('こんにちは世界');
      expect(global.fetch).toHaveBeenCalledTimes(2);

      // 2回目のプロンプトにも"STRICT REQUIREMENTS"は含まれない（通常プロンプト）
      const secondBody = getRequestBody(1);
      expect(secondBody.messages[0].content).not.toContain('STRICT REQUIREMENTS');
      expect(secondBody.messages[0].content).toContain('IMPORTANT RULES');
    });

    it('検証エラー→ネットワークエラー→成功でも強化プロンプトを使う', async () => {
      // 1回目: 検証失敗
      // 2回目: ネットワークエラー（強化プロンプト使用）
      // 3回目: 成功（強化プロンプト継続）
      (global.fetch as jest.Mock)
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: () => Promise.resolve(({ choices: [{ message: { content: '你好世界' } }] })),
        })
        .mockRejectedValueOnce(new Error('Network error'))
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: () => Promise.resolve(({ choices: [{ message: { content: 'こんにちは世界' } }] })),
        });

      const result = await client.translate('你好世界', 'zh', 'ja');

      expect(result).toBe('こんにちは世界');
      expect(global.fetch).toHaveBeenCalledTimes(3);

      // 2回目・3回目ともに強化プロンプト
      const secondBody = getRequestBody(1);
      expect(secondBody.messages[0].content).toContain('STRICT REQUIREMENTS');

      const thirdBody = getRequestBody(2);
      expect(thirdBody.messages[0].content).toContain('STRICT REQUIREMENTS');
    });
  });

  describe('リトライ時の待機時間', () => {
    it('検証エラー時は500msの短い待機時間でリトライする', async () => {
      // sleepモックを解除して実際の待機時間を測定
      jest.restoreAllMocks();

      // 1回目: 検証失敗
      // 2回目: 成功
      (global.fetch as jest.Mock)
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: () => Promise.resolve(({ choices: [{ message: { content: '你好世界' } }] })),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: () => Promise.resolve(({ choices: [{ message: { content: 'こんにちは世界' } }] })),
        });

      const startTime = Date.now();
      const result = await client.translate('你好世界', 'zh', 'ja');
      const elapsed = Date.now() - startTime;

      expect(result).toBe('こんにちは世界');
      expect(global.fetch).toHaveBeenCalledTimes(2);

      // 500ms程度の待機時間（誤差を考慮して400-700msの範囲）
      expect(elapsed).toBeGreaterThanOrEqual(400);
      expect(elapsed).toBeLessThan(1500);
    });

    it('ネットワークエラー時は指数バックオフでリトライする', async () => {
      // sleepモックを解除して実際の待機時間を測定
      jest.restoreAllMocks();

      // 1回目: ネットワークエラー
      // 2回目: 成功
      (global.fetch as jest.Mock)
        .mockRejectedValueOnce(new Error('Network error'))
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: () => Promise.resolve(({ choices: [{ message: { content: 'こんにちは世界' } }] })),
        });

      const startTime = Date.now();
      const result = await client.translate('你好世界', 'zh', 'ja');
      const elapsed = Date.now() - startTime;

      expect(result).toBe('こんにちは世界');
      expect(global.fetch).toHaveBeenCalledTimes(2);

      // 指数バックオフ: 1000ms程度の待機時間（誤差を考慮して900-1500msの範囲）
      expect(elapsed).toBeGreaterThanOrEqual(900);
      expect(elapsed).toBeLessThan(2000);
    });
  });

  describe('翻訳結果の検証', () => {
    it('元テキストと翻訳結果が同一の場合はVALIDATION_ERRORを投げる', async () => {
      const originalText = '你好世界';
      const mockResponse = {
        choices: [
          {
            message: {
              content: '你好世界', // 元テキストと同じ
            },
          },
        ],
      };

      (global.fetch as jest.Mock).mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockResponse),
      });

      await expect(
        client.translate(originalText, 'zh', 'ja')
      ).rejects.toThrow('Translation failed: output is identical to input');
    });

    it('日本語翻訳時に日本語文字が全く含まれない場合はエラーを投げる', async () => {
      const mockResponse = {
        choices: [
          {
            message: {
              content: 'English only text', // 英語のみ（日本語文字なし）
            },
          },
        ],
      };

      // maxRetries=3なので、4回とも同じ英語のレスポンスを返す
      (global.fetch as jest.Mock)
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: () => Promise.resolve(mockResponse),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: () => Promise.resolve(mockResponse),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: () => Promise.resolve(mockResponse),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: () => Promise.resolve(mockResponse),
        });

      await expect(
        client.translate('你好世界', 'zh', 'ja')
      ).rejects.toThrow('Translation failed: output does not contain Japanese characters');
    });

    it('中国語翻訳時に中国語文字が含まれない場合はエラーを投げる', async () => {
      const mockResponse = {
        choices: [
          {
            message: {
              content: 'English text', // 英語（中国語なし、元テキストとも異なる）
            },
          },
        ],
      };

      // maxRetries=3なので、4回とも同じ英語のレスポンスを返す
      (global.fetch as jest.Mock)
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: () => Promise.resolve(mockResponse),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: () => Promise.resolve(mockResponse),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: () => Promise.resolve(mockResponse),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: () => Promise.resolve(mockResponse),
        });

      await expect(
        client.translate('Hello World', 'en', 'zh')
      ).rejects.toThrow('Translation failed: output does not contain Chinese characters');
    });

    it('日本語翻訳で漢字+ひらがな・カタカナがあれば成功', async () => {
      const mockResponse = {
        choices: [
          {
            message: {
              content: '世界こんにちは', // 漢字+ひらがな
            },
          },
        ],
      };

      (global.fetch as jest.Mock).mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockResponse),
      });

      const result = await client.translate('你好世界', 'zh', 'ja');
      expect(result).toBe('世界こんにちは');
    });

    it('日本語翻訳で漢字のみでも成功（固有名詞など）', async () => {
      const mockResponse = {
        choices: [
          {
            message: {
              content: '東京', // 漢字のみ
            },
          },
        ],
      };

      (global.fetch as jest.Mock).mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockResponse),
      });

      const result = await client.translate('Tokyo', 'en', 'ja');
      expect(result).toBe('東京');
    });

    it('中国語翻訳で漢字が含まれていれば成功', async () => {
      const mockResponse = {
        choices: [
          {
            message: {
              content: '你好世界',
            },
          },
        ],
      };

      (global.fetch as jest.Mock).mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockResponse),
      });

      const result = await client.translate('こんにちは世界', 'ja', 'zh');
      expect(result).toBe('你好世界');
    });
  });

  describe('原文にない【】の除去', () => {
    const mockOk = (content: string): void => {
      (global.fetch as jest.Mock).mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ choices: [{ message: { content } }] }),
      });
    };

    it('原文にない【】が訳文に混ざった場合は取り除いて返す', async () => {
      mockOk('ソ連崩壊後、キューバが直面した困難は北朝鮮よりはるかに深刻だった】【。');

      const result = await client.translate(
        '苏联解体后古巴面临的困难远甚于朝鲜。',
        'zh',
        'ja'
      );

      expect(result).toBe(
        'ソ連崩壊後、キューバが直面した困難は北朝鮮よりはるかに深刻だった。'
      );
    });

    it('原文に【】がある場合は訳文の【】を残す', async () => {
      mockOk('【お知らせ】明日はメンテナンスです。');

      const result = await client.translate('【通知】明天维护。', 'zh', 'ja');

      expect(result).toBe('【お知らせ】明日はメンテナンスです。');
    });

    it('【】を取り除いたときは警告ログを出す', async () => {
      const warnSpy = jest.spyOn(logger, 'warn');
      mockOk('こんにちは】【。');

      await client.translate('你好。', 'zh', 'ja');

      expect(warnSpy).toHaveBeenCalledWith(
        'Removed stray brackets from translation',
        expect.objectContaining({ sourceLang: 'zh', targetLang: 'ja' })
      );
      warnSpy.mockRestore();
    });

    it('通常プロンプトと強化プロンプトの両方に【】を付け足さないルールが含まれる', async () => {
      // 1回目: 検証失敗（原文と同一）→ 2回目: 強化プロンプトで成功
      mockOk('你好世界');
      mockOk('こんにちは世界');

      await client.translate('你好世界', 'zh', 'ja');

      expect(getRequestBody(0).messages[0].content).toContain('【】');
      expect(getRequestBody(1).messages[0].content).toContain('【】');
    });
  });

  describe('detectLanguage', () => {
    it('日本語テキストを正しく検出する', async () => {
      const mockResponse = {
        choices: [{ message: { content: 'ja' } }],
      };

      (global.fetch as jest.Mock).mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockResponse),
      });

      const result = await client.detectLanguage('こんにちは');

      expect(result).toBe('ja');
      expect(global.fetch).toHaveBeenCalledTimes(1);

      const body = getRequestBody(0);
      expect(body.temperature).toBe(0);
      expect(body.max_tokens).toBe(100);
    });

    it('中国語テキストを正しく検出する', async () => {
      const mockResponse = {
        choices: [{ message: { content: 'zh' } }],
      };

      (global.fetch as jest.Mock).mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockResponse),
      });

      const result = await client.detectLanguage('你好');

      expect(result).toBe('zh');
    });

    it('英語テキストでunsupportedを返す', async () => {
      const mockResponse = {
        choices: [{ message: { content: 'unsupported' } }],
      };

      (global.fetch as jest.Mock).mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockResponse),
      });

      const result = await client.detectLanguage('Hello World');

      expect(result).toBe('unsupported');
    });

    it('引用符付きの結果を正しく処理する', async () => {
      const mockResponse = {
        choices: [{ message: { content: '"ja"' } }],
      };

      (global.fetch as jest.Mock).mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockResponse),
      });

      const result = await client.detectLanguage('こんにちは');

      expect(result).toBe('ja');
    });

    it('大文字の結果を正しく処理する', async () => {
      const mockResponse = {
        choices: [{ message: { content: 'JA' } }],
      };

      (global.fetch as jest.Mock).mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockResponse),
      });

      const result = await client.detectLanguage('こんにちは');

      expect(result).toBe('ja');
    });

    it('APIエラー時（リトライ超過）にTranslationErrorを投げる', async () => {
      // 4回（初回+3回リトライ）全て500エラーを返す
      for (let i = 0; i < 4; i++) {
        (global.fetch as jest.Mock).mockResolvedValueOnce({
          ok: false,
          status: 500,
          statusText: 'Internal Server Error',
          text: () => Promise.resolve('Server Error'),
          headers: { get: () => null },
        });
      }

      await expect(client.detectLanguage('こんにちは')).rejects.toThrow(
        TranslationError
      );
      expect(global.fetch).toHaveBeenCalledTimes(4);
    });

    it('認証エラー時にAUTH_ERRORを投げる', async () => {
      (global.fetch as jest.Mock).mockResolvedValueOnce({
        ok: false,
        status: 401,
        statusText: 'Unauthorized',
        text: () => Promise.resolve('Unauthorized'),
        headers: { get: () => null },
      });

      try {
        await client.detectLanguage('こんにちは');
        fail('Expected TranslationError to be thrown');
      } catch (error) {
        expect(error).toBeInstanceOf(TranslationError);
        expect((error as TranslationError).code).toBe(ErrorCode.AUTH_ERROR);
      }
    });

    it('ネットワークエラー時（リトライ超過）にNETWORK_ERRORを投げる', async () => {
      // 4回（初回+3回リトライ）全てネットワークエラー
      for (let i = 0; i < 4; i++) {
        (global.fetch as jest.Mock).mockRejectedValueOnce(
          new Error('Network failure')
        );
      }

      try {
        await client.detectLanguage('こんにちは');
        fail('Expected TranslationError to be thrown');
      } catch (error) {
        expect(error).toBeInstanceOf(TranslationError);
        expect((error as TranslationError).code).toBe(ErrorCode.NETWORK_ERROR);
      }
      expect(global.fetch).toHaveBeenCalledTimes(4);
    });

    it('予想外の言語はunsupportedとして扱う', async () => {
      const mockResponse = {
        choices: [{ message: { content: 'korean' } }],
      };

      (global.fetch as jest.Mock).mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockResponse),
      });

      const result = await client.detectLanguage('안녕하세요');

      expect(result).toBe('unsupported');
    });

    it('バッククォート付きの結果を正しく処理する', async () => {
      const mockResponse = {
        choices: [{ message: { content: '`ja`' } }],
      };

      (global.fetch as jest.Mock).mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockResponse),
      });

      const result = await client.detectLanguage('こんにちは');

      expect(result).toBe('ja');
    });

    it('句読点付きの結果を正しく処理する', async () => {
      const mockResponse = {
        choices: [{ message: { content: 'ja.' } }],
      };

      (global.fetch as jest.Mock).mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockResponse),
      });

      const result = await client.detectLanguage('こんにちは');

      expect(result).toBe('ja');
    });

    it('japaneseという回答をjaとして処理する', async () => {
      const mockResponse = {
        choices: [{ message: { content: 'japanese' } }],
      };

      (global.fetch as jest.Mock).mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockResponse),
      });

      const result = await client.detectLanguage('こんにちは');

      expect(result).toBe('ja');
    });

    it('chineseという回答をzhとして処理する', async () => {
      const mockResponse = {
        choices: [{ message: { content: 'chinese' } }],
      };

      (global.fetch as jest.Mock).mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockResponse),
      });

      const result = await client.detectLanguage('你好');

      expect(result).toBe('zh');
    });

    it('500エラーでリトライして成功する', async () => {
      const successResponse = {
        choices: [{ message: { content: 'ja' } }],
      };

      (global.fetch as jest.Mock)
        .mockResolvedValueOnce({
          ok: false,
          status: 500,
          statusText: 'Internal Server Error',
          text: () => Promise.resolve('Server Error'),
          headers: { get: () => null },
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: () => Promise.resolve(successResponse),
        });

      const result = await client.detectLanguage('こんにちは');

      expect(result).toBe('ja');
      expect(global.fetch).toHaveBeenCalledTimes(2);
    });

    it('429エラーでリトライして成功する', async () => {
      const successResponse = {
        choices: [{ message: { content: 'zh' } }],
      };

      (global.fetch as jest.Mock)
        .mockResolvedValueOnce({
          ok: false,
          status: 429,
          statusText: 'Too Many Requests',
          text: () => Promise.resolve('Rate limit'),
          headers: { get: (name: string) => (name === 'Retry-After' ? '1' : null) },
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: () => Promise.resolve(successResponse),
        });

      const result = await client.detectLanguage('你好');

      expect(result).toBe('zh');
      expect(global.fetch).toHaveBeenCalledTimes(2);
    });

    it('認証エラーはリトライしない', async () => {
      (global.fetch as jest.Mock).mockResolvedValueOnce({
        ok: false,
        status: 401,
        statusText: 'Unauthorized',
        text: () => Promise.resolve('Unauthorized'),
        headers: { get: () => null },
      });

      await expect(client.detectLanguage('こんにちは')).rejects.toThrow(TranslationError);

      // 認証エラーはリトライしないので1回のみ
      expect(global.fetch).toHaveBeenCalledTimes(1);
    });
  });
});
