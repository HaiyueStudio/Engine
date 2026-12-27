import {cp,mkdir,mkdtemp,readFile,readdir,rm,symlink} from 'node:fs/promises';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {existsSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
const [editorArg,archiveArg]=process.argv.slice(2);
if(!archiveArg) throw Error('Usage: verify-editor-build.mjs <Editor checkout> <editor-kit tarball>');
const editor=resolve(editorArg),archive=resolve(archiveArg);
const stage=await mkdtemp(join(editor,'artifacts/rive-consumer-'));
const filter=path=>!/[\\/](node_modules|dist|dist-test|artifacts|\.git|vendor)([\\/]|$)/.test(path);
try {
  for(const name of ['package.json','tsconfig.base.json','scripts','config','AnimationEditor'])
    await cp(join(editor,name),join(stage,name),{recursive:true,filter});
  const deps=join(stage,'node_modules');await mkdir(deps);
  for(const entry of await readdir(join(editor,'node_modules'),{withFileTypes:true})) {
    if(entry.name==='@haiyue' || entry.name==='@haiyue-research') continue;
    if(entry.isDirectory() || entry.isSymbolicLink()) await symlink(join(editor,'node_modules',entry.name),join(deps,entry.name),'junction');
  }
  for(const scope of ['@haiyue','@haiyue-research']) {
    const dest=join(deps,scope);await mkdir(dest);
    const source=join(editor,'node_modules',scope);
    if(existsSync(source)) for(const entry of await readdir(source,{withFileTypes:true})) {
      if(scope==='@haiyue-research' && entry.name==='rive-editor-kit') continue;
      if(entry.isDirectory() || entry.isSymbolicLink()) await symlink(join(source,entry.name),join(dest,entry.name),'junction');
    }
  }
  const kit=join(deps,'@haiyue-research/rive-editor-kit');await mkdir(kit);
  execFileSync('tar',['-xzf',archive,'-C',kit,'--strip-components=1']);
  const toolModules=fileURLToPath(new URL('../../node_modules/',import.meta.url));
  const pkg=JSON.parse(await readFile(join(kit,'package.json')));
  for(const name of Object.keys(pkg.dependencies??{})) {
    const source=join(toolModules,name),target=join(kit,'node_modules',name);
    if(!existsSync(source)) throw Error('Missing candidate dependency '+name);
    await mkdir(dirname(target),{recursive:true}); await symlink(source,target,'junction');
  }
  const npm=process.env.npm_execpath ?? join(dirname(process.execPath),'node_modules/npm/bin/npm-cli.js');
  process.env.npm_config_cache=join(stage,'.npm-cache');
  for(const task of ['typecheck','test','build'])
    execFileSync(process.execPath,[npm,'run',task],{cwd:join(stage,'AnimationEditor'),stdio:'inherit'});
} finally {await rm(stage,{recursive:true,force:true});}
