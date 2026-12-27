// Lower a list counter formula only while every intermediate integer is exactly
// representable by both Rive float32 and the HYA number evaluator.
export function integerFormula(rows, inputBound, float32=false) {
  if (!rows?.length || rows.length>128 || (!float32 && inputBound===undefined)) return;
  const output=[], operators=[], bounds=[];
  let operand=true;
  // A function token opens its own argument list. An ordinary parenthesis
  // cannot consume an argument separator belonging to an outer function.
  const groups=[];
  const precedence=op=>op==='%'?0:op==='*'||op==='/'?2:1;
  function emit() {
    const op=operators.pop(), right=bounds.pop(), left=bounds.pop();
    if (left===undefined || right===undefined) return false;
    const bound=op==='*' ? left*right : left+right;
    if (!float32 && bound>2**24) return false;
    bounds.push(bound);
    output.push({kind:'operator',value:op});
    return true;
  }
  for (const {visit:{sourceName:name},fields} of rows) {
    if (operand && (name==='FormulaTokenInput' || name==='FormulaTokenValue')) {
      const input=name==='FormulaTokenInput', value=fields.operationValue??1;
      if (!input && (!Number.isFinite(value)||(!float32 && (!Number.isSafeInteger(value)||Math.abs(value)>2**24)))) return;
      output.push(input ? {kind:'input',value:'input'} : {kind:'value',value});
      bounds.push(input ? inputBound??0 : Math.abs(value));
      operand=false;
    } else if (operand && (name==='FormulaTokenParenthesisOpen' || (float32 && name==='FormulaTokenFunction'))) {
      const fn=name==='FormulaTokenFunction' ? fields.functionType??0 : undefined;
      if (fn!==undefined && (!Number.isInteger(fn)||fn<0||fn>15)) return;
      groups.push({fn,count:1,base:bounds.length});
      operators.push('(');
    } else if (!operand && (name==='FormulaTokenParenthesisClose'||name==='FormulaTokenArgumentSeparator')) {
      while (operators.length && operators.at(-1)!=='(') if (!emit()) return;
      const frame=groups.at(-1);
      if (!frame || bounds.length!==frame.base+frame.count) return;
      if (name==='FormulaTokenArgumentSeparator') {
        if(frame.fn===undefined) return;
        frame.count++;
        operand=true;
        continue;
      }
      groups.pop();
      operators.pop();
      const {fn,count}=frame;
      if(fn!==undefined) {
        if(fn>=2 && count!==([6,15].includes(fn)?2:1)) return;
        bounds.splice(frame.base,count,0);
        output.push({kind:'function',value:`f${fn}:${count}`});
      }
    } else if (!operand && name==='FormulaTokenOperation') {
      const op=(float32?['+','-','*','/','%']:['+','-','*'])[fields.operationType??0];
      if (!op) return;
      while (operators.length && operators.at(-1)!=='(' && precedence(operators.at(-1))>=precedence(op))
        if (!emit()) return;
      operators.push(op);operand=true;
    } else return;
  }
  if (operand) return;
  while (operators.length) if (operators.at(-1)==='(' || !emit()) return;
  if (bounds.length===1) return {tokens:output,bound:bounds[0]};
}

/** Lower the arithmetic_operation.hpp ordinal into the existing float32 VM.
 * Reverse follows the SDK, including pass-through for lossy operations. */
export function arithmeticTokens(type,input,operand,inverse=false) {
  if(!Number.isInteger(type) || type<0 || type>18)return;
  if(type<=4) {
    if(inverse && type===4)return input;
    if(inverse && type>=2 && operand===0)return;
    if(operand===undefined)return;
    return [...input,operand,(inverse?['-','+','/','*']:['+','-','*','/','%'])[type]];
  }
  if(type===6)return operand===undefined || (inverse && operand===0) ? undefined :
    [...input,...(inverse?[1,operand,'/']:[operand]),'f6:2'];
  if(inverse && type>=15)return input;
  if(inverse && type>=9)return [...input,'f'+(type<12?type+3:type-3)+':1'];
  if(inverse && type===5)return [...input,2,'f6:2'];
  if(type===15)return operand===undefined?undefined:[...input,operand,'f15:2'];
  const fn=inverse ? (type===7?8:7) : type<16?type:[2,4,3][type-16];
  return [...input,'f'+fn+':1'];
}
