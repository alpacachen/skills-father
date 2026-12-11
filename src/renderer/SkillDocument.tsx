import { FileText } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import rehypeSlug from 'rehype-slug';
import { useLanguage } from './i18n';
import { errorMessage, localizeNotice } from './notices';
import type { SkillFile, SkillPreview } from '../shared/types';
import { Button, Spinner } from './ui';

const headingPrefix = 'preview-heading-';

function resolveAttachment(current: string, href: string) {
  const root = new URL('https://skill-preview.invalid/skill/');
  const base = new URL(current.split('/').map(encodeURIComponent).join('/'), root);
  if (href.startsWith('/') || href.includes('\\')) return null;
  try {
    const target = new URL(href, base);
    if (target.origin !== root.origin || !target.pathname.startsWith(root.pathname)) return null;
    return {
      path: decodeURIComponent(target.pathname.slice(root.pathname.length)),
      anchor: decodeURIComponent(target.hash.slice(1)),
    };
  } catch {
    return null;
  }
}

function InlineImage({ token, file, alt }: { token: string; file: string; alt: string }) {
  const [src, setSrc] = useState('');
  useEffect(() => {
    let active = true;
    setSrc('');
    window.skillsFather.readPreviewFile(token, file).then(
      (result) => { if (active && result.kind === 'image') setSrc(result.url); },
      () => {},
    );
    return () => { active = false; };
  }, [token, file]);
  return src ? <img src={src} alt={alt} /> : <span>{alt}</span>;
}

type Selection = { path: string; file?: SkillFile; error?: string; anchor?: string };

export default function SkillDocument({ load }: { load: () => Promise<SkillPreview> }) {
  const { t, language } = useLanguage();
  const [loadPreview] = useState(() => load);
  const [attempt, setAttempt] = useState(0);
  const [preview, setPreview] = useState<SkillPreview | null>(null);
  const [loadError, setLoadError] = useState('');
  const [selection, setSelection] = useState<Selection | null>(null);
  const fileRequest = useRef(0);
  const reader = useRef<HTMLElement>(null);

  useEffect(() => {
    let active = true;
    let token = '';
    const close = () => { if (token) void window.skillsFather.closeSkillPreview(token).catch(() => {}); };
    Promise.resolve().then(loadPreview).then(
      (result) => {
        token = result.token;
        if (!active) { close(); return; }
        setPreview(result);
        setSelection({ path: result.entry, file: result.document });
      },
      (error) => { if (active) setLoadError(errorMessage(error)); },
    );
    return () => {
      active = false;
      fileRequest.current++;
      close();
    };
  }, [loadPreview, attempt]);

  function scrollToAnchor(anchor: string) {
    for (const id of [headingPrefix + anchor, anchor]) {
      const element = document.getElementById(id);
      if (element && reader.current?.contains(element)) {
        element.scrollIntoView({ block: 'start' });
        return;
      }
    }
  }

  useEffect(() => {
    if (!selection?.file || !reader.current) return;
    if (selection.anchor) scrollToAnchor(selection.anchor);
    else reader.current.scrollTop = 0;
  }, [selection]);

  function select(file: string, anchor?: string) {
    if (!preview || (selection?.path === file && selection.file)) {
      if (anchor) scrollToAnchor(anchor);
      return;
    }
    const request = ++fileRequest.current;
    if (file === preview.entry) {
      setSelection({ path: file, file: preview.document, anchor });
      return;
    }
    setSelection({ path: file });
    window.skillsFather.readPreviewFile(preview.token, file).then(
      (content) => { if (request === fileRequest.current) setSelection({ path: file, file: content, anchor }); },
      (error) => { if (request === fileRequest.current) setSelection({ path: file, error: errorMessage(error) }); },
    );
  }

  if (loadError) return (
    <div className="empty">
      <p className="meta" role="alert">{localizeNotice(loadError, language)}</p>
      <Button size="sm" onClick={() => { setLoadError(''); setAttempt((value) => value + 1); }}>{t('重试')}</Button>
    </div>
  );
  if (!preview || !selection) return <p className="status-line" role="status"><Spinner />{t('正在读取 SKILL.md…')}</p>;

  const { path, file, error } = selection;
  const files = new Set(preview.files);
  const markdown = file?.kind === 'text' && /\.(md|markdown)$/i.test(path)
    ? file.text.replace(/^\uFEFF?---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/, '') : null;

  return (
    <div className={preview.files.length > 1 ? 'preview preview--files' : 'preview'}>
      {preview.files.length > 1 && (
        <nav className="files" aria-label={t('技能文件')}>
          {[preview.entry, ...preview.files.filter((filePath) => filePath !== preview.entry)].map((filePath) => (
            <button key={filePath} type="button" aria-current={path === filePath ? 'true' : undefined} onClick={() => select(filePath)}>
              <FileText size={13} aria-hidden="true" /><span>{filePath}</span>
            </button>
          ))}
        </nav>
      )}
      <section className="reader" ref={reader} aria-label={path}>
        <div className="skill-file-heading">{path}</div>
        {error ? <p className="notice" data-tone="error" role="alert">{localizeNotice(error, language)}</p>
          : !file ? <p className="status-line"><Spinner />{t('正在读取文件…')}</p>
          : markdown !== null ? (
            <div className="skill-markdown">
              <Markdown skipHtml remarkPlugins={[remarkGfm]} rehypePlugins={[[rehypeSlug, { prefix: headingPrefix }]]} components={{
                a: ({ href, children }) => {
                  if (!href) return <span>{children}</span>;
                  const link = resolveAttachment(path, href);
                  if (link && files.has(link.path)) {
                    return <a href={href} onClick={(event) => { event.preventDefault(); select(link.path, link.anchor); }}>{children}</a>;
                  }
                  if (/^https?:\/\//i.test(href)) return (
                    <a href={href} onClick={(event) => { event.preventDefault(); void window.skillsFather.openPreviewLink(href).catch(() => {}); }}>{children}</a>
                  );
                  return <span>{children}</span>;
                },
                img: ({ src, alt = '' }) => {
                  const link = typeof src === 'string' ? resolveAttachment(path, src) : null;
                  return link && files.has(link.path)
                    ? <InlineImage token={preview.token} file={link.path} alt={alt} />
                    : <span>{alt}</span>;
                },
              }}>{markdown}</Markdown>
            </div>
          ) : file.kind === 'text' ? <pre className="skill-document">{file.text}</pre>
            : file.kind === 'image' ? <img className="skill-preview-image" src={file.url} alt={path} />
              : <p className="status-line" role="status">{t(file.kind === 'large' ? '文件过大，无法预览。' : '此文件类型暂不支持预览。')}</p>}
      </section>
    </div>
  );
}
