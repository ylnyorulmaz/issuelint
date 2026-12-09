import type { Task } from './analyzer.ts';
import { prepareReviewTask } from './review-task.ts';

export const EXPORT_FIELDS = [
  ['title','Title'],
  ['domain','Area'],
  ['type','Task type'],
  ['description','Description'],
  ['scope','Scope / target audience'],
  ['outcome','Expected outcome'],
  ['references','References'],
  ['criteria','Completion / acceptance criteria'],
  ['context','Constraints and context'],
] as const;
export type TaskExportFormat = 'md' | 'json' | 'txt';

/** Only allowlisted task fields; never serialize form state, credentials or results. */
export function exportTask(task: Task): Task {
  const prepared = prepareReviewTask(task);
  return {
    title: prepared.title, description: prepared.description, domain: prepared.domain,
    type: prepared.type, scope: prepared.scope ?? '', outcome: prepared.outcome ?? '',
    references: prepared.references ?? '', criteria: prepared.criteria, context: prepared.context,
  };
}
export function hasExportableTask(task: Task): boolean {
  return EXPORT_FIELDS.some(([key])=>key!=='type' && key!=='domain' && Boolean(task[key]?.trim()));
}
export function serializeTask(task: Task, format: TaskExportFormat): string {
  const snapshot=exportTask(task);
  if(format==='json') return JSON.stringify(snapshot,null,2)+'\n';
  const lines: string[]=[];
  for(const [key,label] of EXPORT_FIELDS){
    const value=snapshot[key];
    if(!value?.trim()) continue;
    if(format==='md') lines.push(key==='title'?'# '+value.replace(/\r?\n/g,' '):'## '+label+'\n\n'+value);
    else lines.push(label+':\n'+value);
  }
  return lines.join('\n\n')+'\n';
}
export function taskFilename(task: Task, format: TaskExportFormat): string {
  // Unicode letters and numbers remain readable; path separators/control characters do not.
  const title=exportTask(task).title.normalize('NFKC').replace(/[^\p{L}\p{N}\p{M}-]+/gu,'-').replace(/^-+|-+$/g,'');
  const slug=Array.from(title).slice(0,70).join('').replace(/-+$/g,'') || 'issuelint-task';
  return 'task-'+slug+'.'+format;
}
export function whatsappTaskUrl(task: Task): string {
  const url=new URL('https://wa.me/');
  url.searchParams.set('text',serializeTask(task,'txt'));
  return url.toString();
}
export function downloadTask(task: Task, format: TaskExportFormat): void {
  const mime={md:'text/markdown;charset=utf-8',json:'application/json;charset=utf-8',txt:'text/plain;charset=utf-8'}[format];
  const url=URL.createObjectURL(new Blob([serializeTask(task,format)],{type:mime}));
  const a=document.createElement('a');
  a.href=url;
  a.download=taskFilename(task,format);
  try {
    document.body.appendChild(a);
    a.click();
  } finally {
    a.remove();
    // Give the browser time to consume the local object URL.
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
}
