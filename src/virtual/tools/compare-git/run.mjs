// 模擬 Git と本物の Git に同じ操作をして、ファイル・状態・履歴を比べる開発用の道具。ゲームには含めない。
//   node src/virtual/tools/compare-git/run.mjs <空の作業ディレクトリ> [シード]
import {execFile,execFileSync} from 'node:child_process'; import fs from 'node:fs'; import path from 'node:path';
const {createRuntime}=await import('../../runtime.mjs');
const root=path.join(process.argv[2],'s'+(process.argv[3]??7)); fs.rmSync(root,{recursive:true,force:true}); fs.mkdirSync(root);
// Windows では cmd/git.exe を経由しないほうが速い。
const direct='C:/Program Files/Git/mingw64/bin/git.exe'; const exe=fs.existsSync(direct)?direct:'git';
const settings=['-c','core.autocrlf=false','-c','core.quotepath=false','-c','merge.conflictStyle=merge','-c','merge.renames=false','-c','core.abbrev=7','-c','advice.detachedHead=false','-c','gc.auto=0'];
const env={...process.env,GIT_CONFIG_GLOBAL:path.join(root,'none'),GIT_CONFIG_NOSYSTEM:'1',GIT_AUTHOR_NAME:'t',GIT_AUTHOR_EMAIL:'t@example.test',GIT_COMMITTER_NAME:'t',GIT_COMMITTER_EMAIL:'t@example.test',GIT_EDITOR:'true',LC_ALL:'C'};
let seed=+process.argv[3]||7; const rnd=n=>{seed=(Math.imul(seed,1103515245)+12345)>>>0;return (seed>>>8)%n}; const pick=a=>a[rnd(a.length)];
const stats={}; let bad=0;
// 約50秒で打ち切る。比べた操作の数は最後に必ず表示する。
const started=Date.now();let compared=0;const late=()=>Date.now()-started>50000;
for(let round=0;round<5&&bad<6&&!late();round++){
 const dir=path.join(root,'r'+round); fs.mkdirSync(dir);
 const g=(...a)=>{try{return{ok:true,out:execFileSync(exe,[...settings,...a],{cwd:dir,env,encoding:'utf8',stdio:['ignore','pipe','pipe']})}}catch(e){return{ok:false,out:e.stdout+e.stderr}}};
 const later=(...a)=>new Promise(done=>execFile(exe,[...settings,...a],{cwd:dir,env,encoding:'utf8'},(error,out,err)=>done(error?'fatal'+err:out)));
 g('init','-q','-b','main');
 const r=createRuntime({scenarios:[{id:'s',version:1,cwd:'/w',git:{root:'/w'}}]}); const id=r.createSession('s',1).data.sessionId; let rev=0;
 const call=(m,...a)=>{const x=r[m](id,rev,...a);rev=x.revision;return x};
 const files=['a','b','d/c','d/e/f'];
 const text=()=>{const L=['1','2','3','4','5','6','7','8'].map(x=>rnd(5)===0?x+'-'+rnd(4):x).filter(()=>rnd(9)>0);return L.join('\n')+(rnd(6)?'\n':'')};
 for(let i=0;i<90&&!late();i++){
  let label,mine,real; const k=rnd(34);
  const git=(...a)=>{label='git '+a.join(' ');mine=call('execute',label);real=g(...a)};
  if(k<7){const f=pick(files),t=text();label='write '+f;if(f.includes('/'))call('execute','mkdir -p '+path.posix.dirname(f));mine=call('writeFile',f,t);fs.mkdirSync(path.dirname(path.join(dir,f)),{recursive:true});fs.writeFileSync(path.join(dir,f),t);real={ok:true}}
  else if(k<8){const f=pick(files);label='rm '+f;mine=call('removeFile',f);real={ok:true};try{fs.unlinkSync(path.join(dir,f))}catch{real={ok:false}}}
  else if(k<11)git('add',pick(['-A','.',...files])); else if(k<13)git('commit','-m','m'+i);
  else if(k===13)git('switch','-c',pick(['x','y'])); else if(k<16)git('switch',pick(['main','x','y']));
  else if(k===16)git('merge',pick(['main','x','y'])); else if(k===17)git('merge','--abort');
  else if(k===18)git('restore',pick(files)); else if(k===19)git('restore','--staged',pick(files));
  else if(k===20)git('reset',pick(['--hard','--mixed','--soft']),pick(['HEAD','HEAD~1','HEAD~2','main','x']));
  else if(k===21)git(pick(['revert','cherry-pick']),pick(['HEAD','HEAD~1','main','x','y','x~1','main~1','y~2']));
  else if(k===22||k===23){const kind=r.inspect(id).data.git.picking;if(!kind)continue;git(kind,pick(['--continue','--abort','--skip']))}
  else if(k===24||k===25){if(!['rebase',null,undefined].includes(r.inspect(id).data.git.picking))continue;git('rebase',pick(['main','x','y','x~1']))} else if(k===26||k===27)git('rebase',pick(['--continue','--abort','--skip']));
  else if(k===28||k===29){if(r.inspect(id).data.git.merging)continue;git('stash',...pick([['push'],['push'],['pop'],['pop'],['apply'],['drop'],['push','-m','s'],['push','-u'],['pop','--index']]))}
  else if(k===30)git('commit','--amend','-m','am'+i); else if(k===31)git('commit',...pick([['-am','all'+i],['-m','only'+i,pick(files)],['-m','only'+i,'--',pick(files),pick(files)],['--amend','-m','onlyam'+i,pick(files)]]));
  else if(k===32)git(...pick([['tag','t'+rnd(3)],['tag','-d','t'+rnd(3)],['merge','--no-ff','-m','nf'+i,pick(['main','x','y'])],['branch','-D',pick(['x','y'])],['checkout',pick(['main~1','x']),'--',pick(files)],['merge','t'+rnd(3)]]));
  else git(...pick([['rm',pick(files)],['rm','--cached',pick(files)],['mv',pick(files),pick(files)],['clean','-fd'],['clean','-f'],['reset',pick(files)],['restore','--source=HEAD~1',pick(files)]]));
  const mineOk=mine.code==='OK'&&!mine.data?.exitCode; const key=label.split(' ').slice(0,2).join(' ').replace(/^(write|rm) .*/,'$1'); stats[key]??=[0,0]; stats[key][mineOk?0:1]++;
  const problems=[]; if(mineOk!==real.ok)problems.push(`ok mine=${mine.code}/${mine.data?.exitCode} real=${real.ok} ${real.out}`);
  const V={}; for(const n of r.inspect(id).data.nodes)if(n.type==='file')V[n.path.slice(3)]=r.readFile(id,n.path).data.text;
  const R={}; for(const f of fs.readdirSync(dir,{recursive:true}).map(x=>x.replaceAll('\\','/')))if(!f.startsWith('.git')&&fs.statSync(path.join(dir,f)).isFile())R[f]=fs.readFileSync(path.join(dir,f),'utf8');
  const norm=s=>s.replace(/(parent of )?[0-9a-f]{7} \(([^)]*)\)/g,'$1ID ($2)');const so=o=>norm(JSON.stringify(Object.entries(o).sort((a,b)=>a[0]<b[0]?-1:1))); if(so(V)!==so(R))problems.push('files\n mine '+so(V)+'\n real '+so(R));
  const st=call('execute','git status').data.entries; const c={none:' ',added:'A',modified:'M',deleted:'D'};
  const ms=st.flatMap(e=>{const p=e.path.slice(3);if(e.conflicted)return['U '+p];if(e.workTreeChange==='untracked')return['?? '+p];if(e.indexChange==='deleted'&&e.workTreeChange==='added')return['D  '+p,'?? '+p];return[c[e.indexChange]+c[e.workTreeChange]+' '+p]}).sort();
  if(/^(write|rm) /.test(label)&&!problems.length)continue; // 次の Git 操作のあとで、まとめて比べる
  const [statusOut,logOut]=await Promise.all([later('status','--porcelain','-uall','--no-renames'),later('log','--format=%P|%s')]);
  const rs=statusOut.split('\n').filter(Boolean).map(l=>/^(UU|AA|DD|DU|UD|AU|UA)/.test(l)?'U '+l.slice(3):l).sort();
  if(ms.join('|')!==rs.join('|'))problems.push('status\n mine '+ms.join('|')+'\n real '+rs.join('|'));
  const rows=logOut.startsWith('fatal')?null:logOut.replace(/\n$/,'').split('\n').map(l=>[l.slice(0,l.indexOf('|')),l.slice(l.indexOf('|')+1)]); const rl=rows?.map(x=>x[1]).sort().join('|'); const ml=(call('execute','git log').data?.commits??[]).map(x=>x.message.split('\n')[0]).sort().join('|'); if(rows&&rl!==ml)problems.push('log\n mine '+ml+'\n real '+rl);
  {const sl=(()=>{try{return fs.readFileSync(path.join(dir,'.git/logs/refs/stash'),'utf8').split('\n').length-1}catch{return 0}})(),ml2=(call('execute','git stash list').data.entries??[]).length;if(sl!==ml2)problems.push('stash '+ml2+'/'+sl);const pr=rows?.map(([p])=>p.split(' ').filter(Boolean).length).sort().join();const pm=(call('execute','git log').data?.commits??[]).map(c=>c.parents.length).sort().join();if(rows&&pr!==pm)problems.push('parents '+pm+' / '+pr);const save=r.snapshot(id).data,back=r.restore(save);if(back.code!=='OK')problems.push('restore '+back.code);else{if(r.snapshot(back.data.sessionId).data!==save)problems.push('snapshot differs');r.closeSession(back.data.sessionId)}}
  compared++;
  // 既知の差: 本物の stash pop / apply は、失敗しても管理外のファイルだけを先に戻す。模擬は何も変えない。
  if(problems.length&&/^git stash (pop|apply)/.test(label)&&!mineOk&&g('status','--porcelain').out.includes('??')&&!problems.some(p=>/^(ok|log|parents|snapshot|restore)/.test(p))){console.log('既知の差（stash の失敗時）でこの回を終了',round+'.'+i);break}
  if(problems.length){bad++;console.log(`#${round}.${i} ${label}\n`+problems.join('\n'));break}
 }}
process.exitCode=bad?1:0;
console.log('違い',bad,'比べた操作',compared,JSON.stringify(stats));
