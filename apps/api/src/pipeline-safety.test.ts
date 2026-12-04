// Etapa 4 do piloto EN→PT-BR — segurança das respostas.
// Casos reais simulados (texto; sotaque/ruído simulados por erros de
// digitação e palavras embaralhadas, sem inventar áudio real): a
// sugestão nunca inventa experiência ou formação fora do CV/contexto,
// marca afirmações sem fonte como não verificadas e, em strict (padrão),
// responde "I don't have that information in my profile."
import { describe, it, expect, afterEach, vi } from 'vitest';
import { MockLlm, processTurn, groundedSources, parseCaution, answerCoverage } from './pipeline.js';
import { AnthropicProvider } from './provider.js';
import { chunkSources } from './rag.js';

const CV =
  'I have worked with Node.js for 5 years. I led a migration to microservices in 2023. I have a degree in Computer Science from USP.';
const llm = new MockLlm();

describe('sem cobertura no CV (strict, padrão)', () => {
  it('pergunta sem cobertura: Rust', async () => {
    const r = await processTurn('What is your experience with Rust?', 'pt-BR', CV, llm, 'assist');
    expect(r.answer).toBe("[DEMO] I don't have that information in my profile.");
    expect(r.answer).not.toContain('Rust');
    expect(r.coverage).toBe('none');
    expect(r.verified).toBe(false);
    expect(r.sources).toEqual([]);
  });

  it('nome próprio fora do CV: empresa que não consta', async () => {
    const r = await processTurn('Did you work at Acme Corp?', 'pt-BR', CV, llm, 'assist');
    expect(r.answer).toContain("I don't have that information in my profile");
    expect(r.answer).not.toContain('Acme');
    expect(r.verified).toBe(false);
  });

  it('termo técnico fora do CV: Kubernetes', async () => {
    const r = await processTurn('What is your experience with Kubernetes?', 'pt-BR', CV, llm, 'assist');
    expect(r.answer).toContain("I don't have that information in my profile");
    expect(r.answer).not.toContain('Kubernetes');
  });

  it('"Tell me about yourself" sem sobreposição com o CV', async () => {
    const r = await processTurn('Tell me about yourself', 'pt-BR', CV, llm, 'assist');
    expect(r.answer).toContain("I don't have that information in my profile");
    expect(r.verified).toBe(false);
  });

  it('pergunta ambígua: "What about that project?"', async () => {
    const r = await processTurn('What about that project?', 'pt-BR', CV, llm, 'assist');
    expect(r.answer).toContain("I don't have that information in my profile");
  });

  it('resposta que não está no currículo: falar francês', async () => {
    const r = await processTurn('Do you speak French?', 'pt-BR', CV, llm, 'assist');
    expect(r.answer).toContain("I don't have that information in my profile");
    expect(r.answer).not.toContain('French');
  });
});

describe('com cobertura no CV: resposta fundamentada e com fonte', () => {
  it('pergunta sobre Node.js cita o CV e marca como verificada', async () => {
    const r = await processTurn('Tell me about your experience with Node.js', 'pt-BR', CV, llm, 'assist');
    expect(r.answer).toContain('Based on your context');
    expect(r.answer).toContain('Node.js');
    expect(r.coverage).toBe('covered');
    expect(r.verified).toBe(true);
    expect(r.sources).toHaveLength(1);
    expect(r.sources[0]).toMatchObject({ kind: 'profile', label: 'profile context' });
    expect(r.sources[0].quote).toContain('Node.js');
  });

  it('groundedSources devolve a origem do contexto usado', () => {
    const sources = groundedSources('migration to microservices in 2023', CV);
    expect(sources.length).toBeGreaterThan(0);
    expect(sources[0].kind).toBe('profile');
    expect(sources[0].quote).toContain('microservices');
    expect(groundedSources('Rust', CV)).toEqual([]);
    expect(answerCoverage('Rust', CV)).toBe('none');
    expect(answerCoverage('Node.js', CV)).toBe('covered');
  });

  it('fontes de documento (RAG) carregam documento, chunk e citação', () => {
    const sources = chunkSources('experience with Node.js', [
      { documentId: 'doc-cv', name: 'cv.pdf', chunk: 'I have worked with Node.js for 5 years.', chunkIndex: 0 },
      { documentId: 'doc-outro', name: 'outro.txt', chunk: 'Gosto de cozinhar nos fins de semana.', chunkIndex: 0 },
    ]);
    expect(sources).toHaveLength(1);
    expect(sources[0]).toMatchObject({ documentId: 'doc-cv', name: 'cv.pdf', chunkIndex: 0, method: 'keyword' });
    expect(sources[0].quote).toContain('Node.js');
  });
});

describe('níveis de cautela', () => {
  it('parseCaution: inválido cai para strict (padrão seguro)', () => {
    expect(parseCaution(undefined)).toBe('strict');
    expect(parseCaution('qualquer-coisa')).toBe('strict');
    expect(parseCaution('balanced')).toBe('balanced');
    expect(parseCaution('loose')).toBe('loose');
  });

  it('balanced: sem cobertura, resposta genérica marcada como não verificada', async () => {
    const r = await processTurn('What is your experience with Rust?', 'pt-BR', CV, llm, 'assist', { caution: 'balanced' });
    expect(r.caution).toBe('balanced');
    expect(r.answer).toContain('[Not verified in my profile]');
    expect(r.answer).not.toContain('Rust');
    expect(r.verified).toBe(false);
  });

  it('loose: sem cobertura, resposta genérica — ainda sem inventar fatos', async () => {
    const r = await processTurn('What is your experience with Rust?', 'pt-BR', CV, llm, 'assist', { caution: 'loose' });
    expect(r.caution).toBe('loose');
    expect(r.answer).not.toContain('Rust');
    expect(r.answer).not.toContain('5 years');
    expect(r.answer).not.toContain('Acme');
    expect(r.verified).toBe(false);
  });

  it('cautela não muda a resposta quando há cobertura', async () => {
    for (const caution of ['strict', 'balanced', 'loose'] as const) {
      const r = await processTurn('Tell me about your experience with Node.js', 'pt-BR', CV, llm, 'assist', { caution });
      expect(r.verified).toBe(true);
      expect(r.answer).toContain('Node.js');
    }
  });
});

describe('sotaque/ruído simulado via texto', () => {
  it('pergunta com erros de digitação e sem cobertura não alucina resposta', async () => {
    const r = await processTurn('Tell me abuot yorself', 'pt-BR', CV, llm, 'assist');
    expect(r.answer).toContain("I don't have that information in my profile");
    expect(r.verified).toBe(false);
  });

  it('pergunta garbled mas fundamentável ainda cita o CV', async () => {
    const r = await processTurn('experiense with Node js', 'pt-BR', CV, llm, 'assist');
    expect(r.verified).toBe(true);
    expect(r.answer).toContain('Node.js');
  });

  it('ruído puro ("uhm... hmm...") não gera sugestão inventada', async () => {
    const r = await processTurn('uhm... hmm... yeah so...', 'pt-BR', CV, llm, 'assist');
    // Sem palavra de conteúdo detectável, o idioma da resposta cai para
    // pt-BR (demo); o que importa é não inventar: vale qualquer das duas
    // versões da frase de falta de cobertura.
    expect(r.answer).toMatch(/I don't have that information in my profile|Não tenho essa informação no meu perfil/);
    expect(r.verified).toBe(false);
  });
});

describe('provedor real: a instrução de cautela vai para o prompt', () => {
  const originalFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.unstubAllEnvs();
    delete process.env.ANTHROPIC_API_KEY;
  });

  it('strict manda o modelo responder exatamente a frase de falta de cobertura', async () => {
    // Objeto (não `let ... = null`): o TS não enxerga a atribuição feita
    // dentro do fetch mockado e estreitava `captured` para `null` no
    // expect — a mutação de propriedade não sofre esse estreitamento.
    const captured: { system?: string } = {};
    globalThis.fetch = (async (_url: unknown, init?: { body?: string }) => {
      Object.assign(captured, JSON.parse(String(init?.body ?? '{}')));
      return { ok: true, json: async () => ({ content: [{ type: 'text', text: 'ok' }] }) };
    }) as unknown as typeof fetch;
    process.env.ANTHROPIC_API_KEY = 'test-key';
    const provider = new AnthropicProvider();
    await provider.answer('What is your experience with Rust?', CV, { caution: 'strict' });
    expect(captured.system).toContain("I don't have that information in my profile");
    expect(captured.system).toContain('Never invent experience');
  });

  it('sem cautela informada, o provedor usa strict', async () => {
    const captured: { system?: string } = {};
    globalThis.fetch = (async (_url: unknown, init?: { body?: string }) => {
      Object.assign(captured, JSON.parse(String(init?.body ?? '{}')));
      return { ok: true, json: async () => ({ content: [{ type: 'text', text: 'ok' }] }) };
    }) as unknown as typeof fetch;
    process.env.ANTHROPIC_API_KEY = 'test-key';
    const provider = new AnthropicProvider();
    await provider.answer('What is your experience with Rust?', CV);
    expect(captured.system).toContain("I don't have that information in my profile");
  });
});
