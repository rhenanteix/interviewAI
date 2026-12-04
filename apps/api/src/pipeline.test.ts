import {it,expect} from 'vitest';import {MockLlm,processTurn,groundedQuotes} from './pipeline.js';
it('translation-only does not generate an answer',async()=>{const x=await processTurn('Hello','pt-BR','',new MockLlm(),'translate');expect(x.answer).toBeNull();expect(x.translation).toContain('DEMO')});
it('assist generates an answer',async()=>{const x=await processTurn('Tell me about yourself','pt-BR','',new MockLlm(),'assist');expect(x.answer).toBeTruthy()});
it('demo dictionary translates known interview phrases',async()=>{
 const x=await processTurn('Tell me about yourself','pt-BR','',new MockLlm(),'translate');
 expect(x.translation).toBe('[DEMO] conte-me sobre você');
 const y=await processTurn('Why do you want to work here','es','',new MockLlm(),'translate');
 expect(y.translation).toBe('[DEMO] por qué quieres trabajar aquí');
});
it('assist answer cites the context when it covers the question',async()=>{
 const ctx='Trabalho com Node.js há 5 anos. Liderei uma migração para microsserviços em 2023.';
 const x=await processTurn('Tell me about your experience with Node.js','pt-BR',ctx,new MockLlm(),'assist');
 expect(x.answer).toContain('Node.js');
 // A resposta sai no idioma da pergunta (inglês), citando o contexto.
 expect(x.answer).toContain('Based on your context');
});
it('assist answer says explicitly when the context does not cover the question',async()=>{
 const x=await processTurn('What is your experience with Rust?','pt-BR','Trabalho com Node.js há 5 anos.',new MockLlm(),'assist');
 // Pergunta em inglês -> resposta em inglês, dizendo que a informação
 // não está no perfil — sem inventar. Etapa 4: strict é o padrão.
 expect(x.answer).toContain("I don't have that information in my profile");
 expect(x.answer).not.toContain('Rust');
 expect(x.coverage).toBe('none');
 expect(x.verified).toBe(false);
 expect(x.sources).toEqual([]);
 expect(x.caution).toBe('strict');
});
it('groundedQuotes returns nothing without overlap',()=>{
 expect(groundedQuotes('Rust','Trabalho com Node.js.')).toEqual([]);
});
