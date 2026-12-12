import { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  Download,
  FileText,
  FolderOpen,
  FolderPlus,
  Image,
  Search,
  Upload,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../api';
import { readSaved, writeSaved } from '../state';
import { useWorkspace } from '../context';
import { useMutation, useResource } from '../hooks';
import { AssetsPanel } from '../components/Assets';
import { Dialog, Empty, ErrorNotice, Loading } from '../components/ui';
import type { Concept } from '../types';

type Material = {
  id: string;
  assetId: string;
  artifactId: string;
  title: string;
  filename: string;
  mimeType: string;
  byteSize: number;
  folder: string;
  revision: number;
  excerpt: string;
  createdAt: string;
  downloadPath: string;
};
type MaterialPage = { items: Material[]; nextCursor: string | null; folders: string[] };
const size = (value: number) =>
  value < 1024
    ? `${value} B`
    : value < 1048576
      ? `${(value / 1024).toFixed(1)} KB`
      : `${(value / 1048576).toFixed(1)} MB`;
export function Library() {
  const { workspace, session, tick, refresh, can, navigate, openClassroom } = useWorkspace();
  const useMaterial = (item: Material) => {
    const scope = [session.userId, workspace.id, workspace.releaseId].join('.');
    const key = 'tf.home-intent.' + scope;
    const intent = readSaved<{
      text: string;
      approach: string;
      concept: string;
      interest: string;
      materialIds?: string[];
    }>(key, { text: '', approach: 'AUTO', concept: '', interest: '' });
    const selected = new Set(intent.materialIds || []);
    selected.add(item.artifactId);
    if (selected.size > 4) {
      setNotice('学习首页已选 4 份资料，请先移除一份。');
      return;
    }
    const names = 'tf.home-sources.' + scope;
    writeSaved(names, {
      ...readSaved<Record<string, string>>(names, {}),
      [item.artifactId]: item.title,
    });
    writeSaved(key, { ...intent, materialIds: [...selected] });
    if (!readSaved<{ materialIds?: string[] }>(key, {}).materialIds?.includes(item.artifactId)) {
      setNotice('浏览器无法暂存选择。请在学习首页选择这份资料。');
      return;
    }
    navigate('home');
  };
  const [tab, setTab] = useState('文档资料');
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  const [folder, setFolder] = useState('');
  const [cursor, setCursor] = useState('');
  const [notice, setNotice] = useState('');
  const [moving, setMoving] = useState<Material | null>(null);
  const [revoking, setRevoking] = useState<Material | null>(null);
  const [newFolder, setNewFolder] = useState('');
  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [destination, setDestination] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const write = useMutation();
  useEffect(() => {
    const timer = setTimeout(() => {
      setSearch(query.trim());
      setCursor('');
    }, 250);
    return () => clearTimeout(timer);
  }, [query]);
  useEffect(() => {
    setCursor('');
  }, [folder]);
  const list = useResource<MaterialPage>(
    can('PRIVATE_DOCUMENT_LIBRARY')
      ? `/workspaces/${workspace.id}/materials?limit=100${cursor ? `&cursor=${cursor}` : ''}${search ? `&q=${encodeURIComponent(search)}` : ''}${folder ? `&folder=${encodeURIComponent(folder)}` : ''}`
      : null,
    tick,
  );
  const concepts = useResource<{ items: Concept[] }>(
    tab === '课程来源' ? `/concepts?releaseId=${workspace.releaseId}` : null,
  );
  const reload = () => {
    refresh();
    list.reload();
  };
  const upload = async (file?: File) => {
    if (!file) return;
    setNotice('');
    if (file.size > 1048576) {
      setNotice('文档最多 1 MiB，请按章节拆分后上传。');
      return;
    }
    const data = new FormData();
    data.append('file', file);
    data.append('folder', folder);
    await write.run(
      () =>
        api.request<Material>(`/workspaces/${workspace.id}/materials`, 'POST', data, {
          idempotent: true,
        }),
      (result) => {
        setNotice(`“${result.filename}”已保存，可以在课堂中引用。`);
        reload();
      },
    );
    if (input.current) input.current.value = '';
  };
  const visible = list.data?.items || [];
  const download = (item: Material) =>
    void write.run(async () => {
      const response = await fetch(item.downloadPath, { credentials: 'same-origin' });
      if (!response.ok) throw Error('资料下载失败，请重新打开后重试。');
      const url = URL.createObjectURL(await response.blob());
      const a = document.createElement('a');
      a.href = url;
      a.download = item.filename;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    });
  return (
    <div className="library-page">
      <div className="section-heading">
        <div>
          <span className="eyebrow">PRIVATE LEARNING LIBRARY</span>
          <h1>资料库</h1>
          <p>把学习材料放在一起，在课堂、导师和作品中继续使用。</p>
        </div>
        {tab === '文档资料' && can('PRIVATE_DOCUMENT_LIBRARY') && (
          <div className="row">
            <button onClick={() => setNewFolderOpen(true)}>
              <FolderPlus size={16} />
              新建文件夹
            </button>
            <button
              className="primary"
              disabled={write.busy}
              onClick={() => input.current?.click()}
            >
              <Upload size={16} />
              {write.busy ? '正在解析与保存…' : '上传资料'}
            </button>
          </div>
        )}
      </div>
      <input
        ref={input}
        type="file"
        hidden
        accept=".txt,.md,.docx,.pdf"
        onChange={(event) => void upload(event.target.files?.[0])}
      />
      <div className="library-tabs" role="group" aria-label="资料类型">
        {[
          ['文档资料', FileText],
          ['图片与音视频', Image],
          ['课程来源', BookOpen],
        ].map(([label, Icon]) => {
          const ItemIcon = Icon as typeof FileText;
          return (
            <button
              key={String(label)}
              aria-pressed={tab === label}
              onClick={() => {
                setTab(String(label));
                setQuery('');
              }}
            >
              <ItemIcon size={16} />
              {String(label)}
            </button>
          );
        })}
      </div>
      <ErrorNotice error={write.error} />
      {notice && (
        <p className="notice" role="status">
          {notice}
        </p>
      )}
      {tab === '图片与音视频' ? (
        <AssetsPanel />
      ) : tab === '课程来源' ? (
        <>
          <ErrorNotice error={concepts.error} retry={concepts.reload} />
          <div className="material-grid">
            {concepts.data?.items.map((concept) => (
              <article className="material-card" key={concept.id}>
                <span className="material-file-icon">
                  <BookOpen size={25} />
                </span>
                <small>{concept.code} · 已发布课程</small>
                <h3>{concept.title}</h3>
                <p>{concept.evidence[0]?.source.title}</p>
                <button
                  className="text-button"
                  onClick={() =>
                    openClassroom
                      ? openClassroom(concept.id, 'read')
                      : navigate('learn', concept.id)
                  }
                >
                  打开课堂与来源 <ArrowRight size={15} />
                </button>
              </article>
            ))}
          </div>
        </>
      ) : (
        <>
          <div className="library-controls">
            <div className="folder-filters">
              <button aria-pressed={!folder} onClick={() => setFolder('')}>
                <FolderOpen size={15} />
                全部资料
              </button>
              {list.data?.folders.map((item) => (
                <button key={item} aria-pressed={folder === item} onClick={() => setFolder(item)}>
                  {item}
                </button>
              ))}
            </div>
            <label className="catalog-search">
              <Search size={16} />
              <input
                aria-label="搜索我的资料"
                maxLength={120}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="搜索名称或正文…"
              />
            </label>
          </div>
          <ErrorNotice error={list.error} retry={list.reload} />
          {list.loading && !list.data ? (
            <Loading />
          ) : !can('PRIVATE_DOCUMENT_LIBRARY') ? (
            <Empty title="文档资料功能尚未启用">当前仍可使用图片与音视频素材，以及课程来源。</Empty>
          ) : visible.length ? (
            <div className="material-grid">
              {visible.map((item) => (
                <article key={item.id} className="material-card">
                  <div className="row spread">
                    <span className="material-file-icon">
                      <FileText size={25} />
                    </span>
                    <span className="soft-tag">
                      {item.filename.split('.').at(-1)?.toUpperCase()}
                    </span>
                  </div>
                  <button
                    className="material-open"
                    onClick={() => navigate('studio', item.artifactId)}
                  >
                    <h3>{item.title}</h3>
                    <p>{item.excerpt}</p>
                  </button>
                  <button className="text-button material-study" onClick={() => useMaterial(item)}>
                    用这份资料学习 <ArrowRight size={14} />
                  </button>
                  <div className="material-meta">
                    <span>{size(item.byteSize)}</span>
                    <span>{item.folder || '未分组'}</span>
                  </div>
                  <div className="material-actions">
                    <button
                      className="text-button"
                      onClick={() => navigate('studio', item.artifactId)}
                    >
                      阅读与编辑 <ArrowRight size={14} />
                    </button>
                    <button
                      className="icon-button"
                      aria-label={`下载 ${item.filename}`}
                      onClick={() => download(item)}
                    >
                      <Download size={16} />
                    </button>
                    <button
                      className="icon-button"
                      aria-label={`移动 ${item.filename}`}
                      onClick={() => {
                        setMoving(item);
                        setDestination(item.folder);
                      }}
                    >
                      <FolderOpen size={16} />
                    </button>
                    <button
                      className="icon-button"
                      aria-label={`撤回 ${item.filename}`}
                      onClick={() => setRevoking(item)}
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                </article>
              ))}
            </div>
          ) : (
            <div className="library-empty">
              <span className="empty-library-icon">
                <FolderOpen size={32} />
              </span>
              <h2>{query || folder ? '这里还没有匹配的资料' : '让你的资料，成为学习的起点'}</h2>
              <p>上传 TXT、Markdown、DOCX 或文字型 PDF。正文可编辑，原文件保留在你的私人空间中。</p>
              <button className="primary" onClick={() => input.current?.click()}>
                <Upload size={16} />
                上传第一份资料
              </button>
              <small>单个文档最多 1 MiB · 扫描件请先转换成文字</small>
            </div>
          )}
          {list.data?.nextCursor && (
            <button onClick={() => setCursor(list.data!.nextCursor!)}>下一页资料</button>
          )}
        </>
      )}
      {newFolderOpen && (
        <Dialog title="新建资料文件夹" onClose={() => setNewFolderOpen(false)}>
          <div className="dialog-heading">
            <h2>新建文件夹</h2>
            <button
              className="icon-button"
              aria-label="关闭新建文件夹"
              onClick={() => setNewFolderOpen(false)}
            >
              <X size={18} />
            </button>
          </div>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void write.run(
                () =>
                  api.request(
                    `/workspaces/${workspace.id}/material-folders`,
                    'POST',
                    { name: newFolder.trim() },
                    { idempotent: true },
                  ),
                () => {
                  setFolder(newFolder.trim());
                  setNewFolder('');
                  setNewFolderOpen(false);
                  reload();
                },
              );
            }}
          >
            <label>
              文件夹名称
              <input
                value={newFolder}
                maxLength={60}
                onChange={(event) => setNewFolder(event.target.value)}
              />
            </label>
            <ErrorNotice error={write.error} />
            <button className="primary" disabled={write.busy || !newFolder.trim()}>
              创建文件夹
            </button>
          </form>
        </Dialog>
      )}
      {moving && (
        <Dialog title="移动资料" onClose={() => setMoving(null)}>
          <div className="dialog-heading">
            <h2>移动“{moving.title}”</h2>
            <button
              className="icon-button"
              aria-label="关闭移动资料"
              onClick={() => setMoving(null)}
            >
              <X size={18} />
            </button>
          </div>
          <label>
            目标文件夹
            <select value={destination} onChange={(event) => setDestination(event.target.value)}>
              <option value="">未分组</option>
              {list.data?.folders.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
          </label>
          <ErrorNotice error={write.error} />
          <button
            className="primary"
            disabled={write.busy}
            onClick={() =>
              void write.run(
                () =>
                  api.request(`/materials/${moving.id}`, 'PATCH', {
                    folder: destination,
                    expectedRevision: moving.revision,
                  }),
                () => {
                  setMoving(null);
                  reload();
                },
              )
            }
          >
            移动资料
          </button>
        </Dialog>
      )}
      {revoking && (
        <Dialog
          title="撤回资料"
          onClose={() => {
            if (!write.busy) setRevoking(null);
          }}
        >
          <div className="dialog-heading">
            <h2>撤回“{revoking.title}”</h2>
            <button
              className="icon-button"
              disabled={write.busy}
              aria-label="关闭撤回资料"
              onClick={() => setRevoking(null)}
            >
              <X size={18} />
            </button>
          </div>
          <p>
            原文件将从私有存储中移除。已经引用它的笔记、课件或任务会标记来源失效，需要重新选择资料后才能继续导出或生成。
          </p>
          <p className="muted small">这项操作无法恢复原文件。请先下载需要保留的副本。</p>
          <ErrorNotice error={write.error} />
          <div className="row">
            <button disabled={write.busy} onClick={() => setRevoking(null)}>
              保留资料
            </button>
            <button
              disabled={write.busy}
              className="danger-text"
              onClick={() =>
                void write.run(
                  () => api.request(`/assets/${revoking.assetId}`, 'DELETE'),
                  () => {
                    const scope = [session.userId, workspace.id, workspace.releaseId].join('.');
                    const key = 'tf.home-intent.' + scope;
                    const current = readSaved<{ materialIds?: string[] }>(key, {});
                    if (current.materialIds?.includes(revoking.artifactId))
                      writeSaved(key, {
                        ...current,
                        materialIds: current.materialIds.filter((id) => id !== revoking.artifactId),
                      });
                    const titles = readSaved<Record<string, string>>(
                      'tf.home-sources.' + scope,
                      {},
                    );
                    delete titles[revoking.artifactId];
                    writeSaved('tf.home-sources.' + scope, titles);
                    setRevoking(null);
                    setNotice('资料已撤回，相关引用会按来源状态重新核对。');
                    reload();
                  },
                )
              }
            >
              确认撤回资料
            </button>
          </div>
        </Dialog>
      )}
    </div>
  );
}
