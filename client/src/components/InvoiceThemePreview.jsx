import React, {useEffect, useRef, useState} from 'react';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import themes from '../../../server/src/quotes/invoice-themes.json';

function SamplePdf({theme}) {
  const canvas = useRef(null);
  const [status, setStatus] = useState('loading');
  const pdfUrl = '/api/quotes/invoice-theme-preview/'+theme;

  useEffect(() => {
    let cancelled = false;
    let documentTask;
    let renderTask;
    async function preview() {
      try {
        const pdfjs = await import('pdfjs-dist');
        if (cancelled) return;
        pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
        documentTask = pdfjs.getDocument({url:pdfUrl, useSystemFonts:true});
        const pdf = await documentTask.promise;
        const page = await pdf.getPage(1);
        if (cancelled) return;
        const viewport = page.getViewport({scale:1.5});
        const target = canvas.current;
        target.width = Math.ceil(viewport.width);
        target.height = Math.ceil(viewport.height);
        renderTask = page.render({canvas:target, viewport});
        await renderTask.promise;
        if (!cancelled) setStatus('ready');
      } catch {
        if (!cancelled) setStatus('error');
      }
    }
    preview();
    return () => {
      cancelled = true;
      renderTask?.cancel();
      documentTask?.destroy().catch(()=>{});
    };
  }, [pdfUrl]);

  return <>
    {status==='loading' && <p role="status">Loading sample PDF…</p>}
    {status==='error' && <p role="status">Preview unavailable. Open the sample PDF below.</p>}
    <canvas ref={canvas} hidden={status!=='ready'} role="img" aria-label={themes[theme].name+' invoice preview'}/>
    <a href={pdfUrl} target="_blank" rel="noreferrer">Open sample PDF</a>
  </>;
}

export default function InvoiceThemePreview({theme,onChange}) {
  const [open,setOpen] = useState(false);
  return <>
    <label>Default invoice PDF theme
      <select value={theme} onChange={e=>onChange(e.target.value)}>
        {Object.entries(themes).map(([id,{name}])=><option key={id} value={id}>{name}</option>)}
      </select>
    </label>
    <p>{themes[theme].description} Save the business profile to apply this layout to new invoices.</p>
    <details className="invoice-theme-preview" onToggle={e=>setOpen(e.currentTarget.open)}>
      <summary>Preview invoice layout</summary>
      {open && <SamplePdf key={theme} theme={theme}/>}
    </details>
  </>;
}
