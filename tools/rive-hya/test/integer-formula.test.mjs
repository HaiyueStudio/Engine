import test from 'node:test';
import assert from 'node:assert/strict';
import {textConverter} from '../scripts/converted-text.mjs';
const row=(sourceName,fields={})=>({visit:{sourceName},fields});
const token=(n,f)=>row('FormulaToken'+n,f);
const x=token('Input'), value=n=>token('Value',{operationValue:n}), op=n=>token('Operation',{operationType:n});
const compile=t=>textConverter([row('DataConverterListToLength'),row('DataConverterFormula'),...t,
  row('DataConverterToString',{flags:3}),row('DataConverterGroup'),
  ...[0,1,2].map(converterId=>row('DataConverterGroupItem',{converterId}))])(3,'list');
test('list formula follows native precedence, grouping and left associative subtraction',()=>{
  for(const [tokens,expected] of [
    [[x,op(1),value(3),op(2),value(2)],['input',3,2,'*','-']],
    [[token('ParenthesisOpen'),x,op(1),value(3),token('ParenthesisClose'),op(2),value(2)],['input',3,'-',2,'*']],
    [[x,op(1),value(3),op(1),value(1)],['input',3,'-',1,'-']]]) {
    const program=compile(tokens);
    assert.deepEqual(program.map(o=>o.op),['list-length','formula','to-string']);
    assert.deepEqual(program[1].tokens.map(t=>t.value),expected);
  }
});
test('unsupported, bound, malformed or non-exact integer formulas stay diagnostic',()=>{
  for(const t of [[x,op(3),value(0)],[x,op(2),value(200)],[x,op(0)],[x,x],[token('ParenthesisOpen'),x],
    [token('Function')],[x,row('DataBindContext')],[value(.5)],[]]) assert.equal(compile(t),undefined);
});
test('continuous numeric input compiles division and Rive modulo precedence into a float32 text binding',()=>{
  const rows=[row('DataConverterFormula'),x,op(4),value(3),op(0),value(.5),op(3),value(2),
    row('DataConverterToString',{flags:3,decimals:4}),row('DataConverterGroup'),
    row('DataConverterGroupItem',{converterId:0}),row('DataConverterGroupItem',{converterId:1})];
  assert.deepEqual(textConverter(rows)(2,'number'),[
    {op:'custom',protocol:'org.haiyue.formula-f32',port:'evaluate',arguments:{tokens:['input',3,.5,2,'/','+','%']}},
    {op:'custom',protocol:'org.haiyue.formula-f32',port:'format',arguments:{decimals:4}},
    {op:'remove-trailing-zeros'}]);
});

test('float functions nest and delimit arguments without crossing parentheses',()=>{
  const fn=functionType=>token('Function',{functionType}), sep=token('ArgumentSeparator'), end=token('ParenthesisClose');
  const code=t=>textConverter([row('DataConverterFormula'),...t,row('DataConverterToString'),
    row('DataConverterGroup'),row('DataConverterGroupItem',{converterId:0}),row('DataConverterGroupItem',{converterId:1})])(2,'number');
  const program=code([fn(1),x,sep,fn(6),value(2),sep,value(3),end,sep,value(2),op(0),value(1),end]);
  assert.deepEqual(program[0].arguments.tokens,['input',2,3,'f6:2',2,1,'+','f1:3']);
  for(const t of [[fn(16),x,end],[fn(6),x,end],[fn(0),sep,x,end],[x,sep,x],
    [fn(2),x,sep,x,end],[fn(1),token('ParenthesisOpen'),x,sep,x,end,end],[fn(0),x]])
    assert.equal(code(t),undefined);
});
