import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, BookOpen, FileText, Search, X } from 'lucide-react';
import { useWorkspace } from '../context';
import { useResource } from '../hooks';
import { Dialog, ErrorNotice } from './ui';
import type { Artifact, Concept } from '../types';
import { artifactLabel } from '../artifactLabel';

export function CommandPalette({ onClose }: { onClose: () => void }) {
  const { workspace, navigate, openClassroom } = useWorkspace();
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const concepts = useResource<{ items: Concept[] }>(`/concepts?releaseId=${workspace.releaseId}`);
  const artifacts = useResource<Artifact[]>(`/workspaces/${workspace.id}/artifacts`);
  const search = query.trim().toLocaleLowerCase();
  const matches = [
    ...(concepts.data?.items || []).map((item) => ({
      id: item.id,
      title: `${item.code} · ${item.title}`,
      kind: '课程章节',
      open: () => {
        if (openClassroom) openClassroom(item.id, 'read');
        else navigate('learn', item.id);
      },
    })),
    ...(artifacts.data || []).map((item) => ({
      id: item.id,
      title: artifactLabel(item.title),
      kind: '我的作品',
      open: () => navigate('studio', item.id),
    })),
    ...(
      [
        ['home', '开始新的学习'],
        ['courses', '浏览课程目录'],
        ['projects', '项目实训'],
        ['library', '查找学习资料'],
        ['practice', '练习与作答记录'],
        ['lab', '打开代码实验'],
        ['progress', '学习进度与复习'],
        ['studio', '作品与错题集'],
        ['tutor', '导师对话记录'],
        ['agents', '学习创作任务'],
        ['memory', '目标与记忆'],
        ['settings', '偏好设置'],
      ] as const
    ).map(([id, title]) => ({ id, title, kind: '快捷操作', open: () => navigate(id) })),
  ]
    .filter((item) => !search || `${item.title} ${item.kind}`.toLocaleLowerCase().includes(search))
    .slice(0, 14);
  const choose = (i: number) => {
    matches[i]?.open();
    onClose();
  };
  useEffect(() => {
    setIndex(0);
  }, [query]);
  useEffect(() => {
    input.current?.focus();
  }, []);
  return (
    <Dialog title="搜索课程、作品与操作" onClose={onClose}>
      <div className="command-search">
        <Search size={20} />
        <input
          ref={input}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="搜索课程、作品，或直接打开工具…"
          aria-label="全局搜索"
          role="combobox"
          aria-expanded="true"
          aria-controls="command-results"
          aria-activedescendant={matches[index] ? `command-${index}` : undefined}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault();
              setIndex((previous) =>
                Math.max(
                  0,
                  Math.min(matches.length - 1, previous + (event.key === 'ArrowDown' ? 1 : -1)),
                ),
              );
            }
            if (event.key === 'Enter' && matches.length) {
              event.preventDefault();
              choose(index);
            }
          }}
        />
        <button className="icon-button" aria-label="关闭搜索" onClick={onClose}>
          <X size={18} />
        </button>
      </div>
      <ErrorNotice error={concepts.error} retry={concepts.reload} />
      <ErrorNotice error={artifacts.error} retry={artifacts.reload} />
      <div id="command-results" className="command-results" role="listbox" aria-label="搜索结果">
        {matches.map((item, i) => (
          <button
            key={`${item.kind}:${item.id}`}
            role="option"
            id={`command-${i}`}
            aria-selected={i === index}
            onClick={() => choose(i)}
            onPointerMove={() => setIndex(i)}
          >
            {item.kind === '我的作品' ? <FileText size={18} /> : <BookOpen size={18} />}
            <span>
              <strong>{item.title}</strong>
              <small>{item.kind}</small>
            </span>
            <ArrowUpRight size={16} />
          </button>
        ))}
        {!matches.length && <p className="empty-description">没有找到匹配内容，试试知识点名称。</p>}
      </div>
      <div className="command-footer">
        <span>↑ ↓ 选择 · Enter 打开</span>
        <kbd>Esc 关闭</kbd>
      </div>
    </Dialog>
  );
}
