// Rebuild an isolated consumer from a complete Engine checkout and the candidate's present sources.
import {cp,mkdir,mkdtemp,readdir,symlink,rm} from 'node:fs/promises';
import {dirname,join,resolve} from 'node:path';
import {execFileSync} from 'node:child_process';
import {existsSync} from 'node:fs';
const [baseArg,candidateArg]=process.argv.slice(2);
if(!candidateArg) throw Error('Usage: verify-engine-build.mjs <complete Engine checkout> <candidate checkout>');
const base=resolve(baseArg),candidate=resolve(candidateArg),modules=['shader-language','engine','animation-spec','extensions'];
const stage=await mkdtemp(join(candidate,'tools/rive-hya/artifacts/engine-consumer-'));
const filter=path=>!/[\\/](node_modules|dist|dist-test|artifacts|\.git)([\\/]|$)/.test(path);
try {
  process.env.npm_config_cache=join(stage,'.npm-cache');
  for(const name of ['package.json','tsconfig.base.json','LICENSE','scripts','config',...modules])
    await cp(join(base,name),join(stage,name),{recursive:true,filter});
  for(const name of modules) for(const part of ['src','test']) {
    const path=join(candidate,name,part);
    if(existsSync(path)) await cp(path,join(stage,name,part),{recursive:true,force:true,filter});
  }
  const deps=join(stage,'node_modules'); await mkdir(deps);
  for(const entry of await readdir(join(base,'node_modules'),{withFileTypes:true})) {
    if(entry.name==='@haiyue' || entry.name==='.bin') continue;
    const source=join(base,'node_modules',entry.name),target=join(deps,entry.name);
    if(entry.isDirectory() || entry.isSymbolicLink()) await symlink(source,target,'junction');
  }
  await mkdir(join(deps,'@haiyue'));
  for(const name of modules) await symlink(join(stage,name),join(deps,'@haiyue',name),'junction');
  const npm=process.env.npm_execpath ?? join(dirname(process.execPath),'node_modules/npm/bin/npm-cli.js');
  for(const name of modules) {
    console.log('Building',name);
    execFileSync(process.execPath,[npm,'run','build','-w','./'+name],{cwd:stage,stdio:'inherit'});
  }
  if(process.argv.includes('--consumers')) for(const name of modules) {
    const task='typecheck';
    console.log(task,name);
    execFileSync(process.execPath,[npm,'run',task,'-w','./'+name],{cwd:stage,stdio:'inherit'});
  }
  if(process.argv.includes('--consumers')) {
    execFileSync(process.execPath,['--test','--test-concurrency=1',
      'engine/test/gui-focus-navigation.test.mjs',
      'extensions/test/semantics-accessibility-parity.test.mjs',
      'extensions/test/animation-startup.test.mjs',
      'extensions/test/animation-production-incremental.test.mjs',
      'extensions/test/layout-production-textures.test.mjs'],{cwd:stage,stdio:'inherit'});
  }
} finally {await rm(stage,{recursive:true,force:true});}
