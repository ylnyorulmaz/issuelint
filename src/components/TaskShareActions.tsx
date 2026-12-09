import { createSignal, For, Show } from 'solid-js';
import type { Task } from '../analyzer';
import { downloadTask, hasExportableTask, serializeTask, whatsappTaskUrl, type TaskExportFormat } from '../task-export';

export function CopyTaskText(props: {value: string; label: string; disabled?: boolean; wholeTask?: boolean}) {
  const [feedback,setFeedback]=createSignal<{value:string;ok:boolean}|null>(null);
  const currentFeedback=()=> {
    const f=feedback();
    return f?.value===props.value ? f : null;
  };
  async function copy() {
    const value=props.value;
    if(props.disabled||!value.trim()) return;
    try {
      await navigator.clipboard.writeText(value);
      setFeedback({value,ok:true});
    } catch {
      setFeedback({value,ok:false});
    }
  }
  return <button type="button"
    class={props.wholeTask?'task-copy-all':'task-field-copy'}
    disabled={props.disabled||!props.value.trim()}
    aria-label={'Copy '+props.label}
    title={currentFeedback()?.ok===false?'Clipboard unavailable. Select the text manually and copy.':'Copy '+props.label}
    onClick={()=>void copy()}>
    <span aria-live="polite">{currentFeedback()?.ok===true?'Copied':currentFeedback()?.ok===false?'Copy failed':props.wholeTask?'Copy task':'Copy'}</span>
  </button>;
}

export function TaskShareActions(props:{task:Task;disabled?:boolean}) {
  const [downloadError,setDownloadError]=createSignal(false);
  const enabled=()=>!props.disabled&&hasExportableTask(props.task);
  function save(format:TaskExportFormat) {
    if(!enabled())return;
    try { downloadTask(props.task,format);setDownloadError(false); }
    catch {setDownloadError(true);}
  }
  return <section class="task-share" aria-label="Copy, download or share task">
    <div class="task-share-heading"><strong>Export or share task</strong><span>Current draft</span></div>
    <div class="task-share-actions">
      <CopyTaskText label="entire task as Markdown" wholeTask value={serializeTask(props.task,'md')} disabled={!enabled()}/>
      <For each={['md','json','txt'] as const}>{format=>
        <button type="button" disabled={!enabled()} aria-label={'Download '+format.toUpperCase()} onClick={()=>save(format)}>{format.toUpperCase()} ↓</button>
      }</For>
      {/* Do not expose task text in DOM hrefs: session analytics may capture clicked URLs. */}
      <button type="button" class="task-whatsapp" disabled={!enabled()} onClick={()=>{
        if(enabled()) window.open(whatsappTaskUrl(props.task),'_blank','noopener,noreferrer');
      }}>WhatsApp ↗</button>
    </div>
    <Show when={downloadError()}><p role="alert" class="task-share-error">Download could not be started. Try copying the task instead.</p></Show>
    <p>Copies and downloads are local. WhatsApp opens a message draft with your task; choose the recipient and send it there. Share confidential work only with authorized recipients.</p>
  </section>;
}
