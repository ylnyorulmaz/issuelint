import assert from 'node:assert/strict';
import { test } from 'node:test';
import { exportTask, hasExportableTask, serializeTask, taskFilename, whatsappTaskUrl, downloadTask, EXPORT_FIELDS } from '../src/task-export.ts';
import { parseTask } from '../worker/schema.ts';

const task={
  title:'Hazırla / Campaign', description:'Draft captions & graphics.\nSchedule 6 posts.',
  domain:'Marketing', type:'Social Media', scope:'LinkedIn & X', outcome:'Invite beta testers',
  references:'https://example.com/brand?a=1&b=2', criteria:'Six posts scheduled.', context:'Access confirmed. Türkçe 🚀',
};
test('all nine task fields survive all formats; application metadata is excluded',()=>{
  const dirty={...task,accessCode:'private-secret',previewCode:'private-secret',analysis:{private:'model-output'},extra:'not-a-task-field'};
  const json=JSON.parse(serializeTask(dirty,'json'));
  assert.deepEqual(json,exportTask(task));
  assert.deepEqual(parseTask(json),parseTask(task));
  assert.equal(Object.keys(json).length,9);
  for(const format of ['md','json','txt']){
    const result=serializeTask(dirty,format);
    assert.doesNotMatch(result,/private-secret|model-output|not-a-task-field|accessCode/);
    for(const [key] of EXPORT_FIELDS)assert.ok(result.includes(task[key].split('\n')[0]),key+' '+format);
  }
  assert.match(serializeTask(task,'md'),/^# Hazırla \/ Campaign\n/);
  assert.match(serializeTask(task,'txt'),/^Title:\nHazırla \/ Campaign/);
});
test('blank draft is disabled; title derives from description; optional text is omitted in human-readable formats',()=>{
  const blank={title:'',description:'',domain:'Other',type:'General',criteria:'',context:''};
  assert.equal(hasExportableTask(blank),false);
  assert.equal(hasExportableTask({...blank,criteria:'Draft criterion'}),true);
  const draft={...blank,description:'   \nFirst line\nSecond line'};
  assert.equal(hasExportableTask(draft),true);
  assert.equal(exportTask(draft).title,'First line');
  assert.doesNotMatch(serializeTask(draft,'md'),/## References|## Scope|## Constraints/);
  assert.equal(JSON.parse(serializeTask(draft,'json')).scope,'');
});
test('filenames are safe, preserve Unicode and use the requested format',()=>{
  for(const format of ['md','json','txt']){
    const filename=taskFilename({...task,title:'../Türkçe: brief / title'},format);
    assert.equal(filename,'task-Türkçe-brief-title.'+format);
    assert.doesNotMatch(filename,/[\\/:]/);
  }
  assert.equal(taskFilename({...task,title:'///'},'md'),'task-issuelint-task.md');
});
test('WhatsApp share targets only wa.me with encoded full plain text and no recipient',()=>{
  const url=new URL(whatsappTaskUrl({...task,accessCode:'private-secret'}));
  assert.equal(url.origin,'https://wa.me');
  assert.equal(url.pathname,'/');
  assert.deepEqual([...url.searchParams.keys()],['text']);
  assert.equal(url.searchParams.get('text'),serializeTask(task,'txt'));
  assert.doesNotMatch(url.toString(),/private-secret/);
});
test('download creates a local UTF-8 Blob with selected filename and triggers browser download',async()=>{
  const originalDocument=globalThis.document, originalCreate=URL.createObjectURL, originalRevoke=URL.revokeObjectURL, originalTimer=globalThis.setTimeout;
  let blob,clicked=false,removed=false,revoked;
  const a={href:'',download:'',click(){clicked=true;},remove(){removed=true;}};
  try {
    globalThis.document={createElement(tag){assert.equal(tag,'a');return a;},body:{appendChild(el){assert.equal(el,a);}}};
    URL.createObjectURL=value=>{blob=value;return 'blob:local-task';};
    URL.revokeObjectURL=url=>{revoked=url;};
    globalThis.setTimeout=fn=>{fn();return 0;};
    for(const [format,mime] of [['md','text/markdown'],['json','application/json'],['txt','text/plain']]){
      clicked=removed=false;revoked=undefined;
      downloadTask(task,format);
      assert.equal(a.href,'blob:local-task');
      assert.equal(a.download,taskFilename(task,format));
      assert.equal(blob.type,mime+';charset=utf-8');
      assert.equal(await blob.text(),serializeTask(task,format));
      assert.ok(clicked&&removed);
      assert.equal(revoked,'blob:local-task');
    }
  } finally {
    globalThis.document=originalDocument;URL.createObjectURL=originalCreate;URL.revokeObjectURL=originalRevoke;globalThis.setTimeout=originalTimer;
  }
});

test('WhatsApp draft URL is generated only by the click handler, not stored in DOM href',async()=>{
  const {readFile}=await import('node:fs/promises');
  const source=await readFile(new URL('../src/components/TaskShareActions.tsx',import.meta.url),'utf8');
  assert.doesNotMatch(source,/href=\{whatsappTaskUrl/);
  assert.match(source,/onClick=\{\(\)=>\{\s*if\(enabled\(\)\) window\.open\(whatsappTaskUrl\(props\.task\),'_blank','noopener,noreferrer'\)/);
});
