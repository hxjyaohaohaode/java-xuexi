import { useEffect, useRef, useState } from 'react';
import { FileText, Save } from 'lucide-react';
import { api } from '../api';
import { useWorkspace } from '../context';
import { useMutation, useResource, useSessionDraft, useUnsavedChanges } from '../hooks';
import type { Artifact, ArtifactVersion, Concept } from '../types';
import { ErrorNotice, Loading } from './ui';

export function LessonNotes({ concept }: { concept: Concept }) {
  const { workspace, session, navigate, refresh } = useWorkspace();
  const title = `${concept.code} · 课堂笔记`;
  const [text, setText] = useSessionDraft(
    `tf.lesson-notes.${session.userId}.${workspace.id}.${concept.id}`,
    '',
  );
  const [savedText, setSavedText] = useState('');
  const [notice, setNotice] = useState('');
  const [created, setCreated] = useState<Artifact | null>(null);
  const initial = useRef(false);
  const list = useResource<Artifact[]>(`/workspaces/${workspace.id}/artifacts`);
  const artifact =
    created || list.data?.find((item) => item.kind === 'DOCUMENT' && item.title === title);
  const version = useResource<ArtifactVersion>(
    artifact?.currentRevision
      ? `/artifacts/${artifact.id}/revisions?revision=${artifact.currentRevision}`
      : null,
  );
  const write = useMutation();
  useEffect(() => {
    if (initial.current || list.loading || (artifact?.currentRevision && !version.data)) return;
    if (list.error || version.error) return;
    const value =
      version.data?.content.kind === 'DOCUMENT'
        ? version.data.content.blocks.map((block) => block.text).join('\n\n')
        : '';
    setSavedText(value);
    if (!text) setText(value);
    initial.current = true;
  }, [list.loading, artifact?.id, version.data]);
  useUnsavedChanges(!!text.trim() && text !== savedText);
  async function save() {
    const target =
      artifact ||
      (await api.request<Artifact>(
        `/workspaces/${workspace.id}/artifacts`,
        'POST',
        { kind: 'DOCUMENT', title },
        { idempotent: true },
      ));
    // Retain a created empty artifact across a failed revision request, so retry cannot duplicate it.
    setCreated(target);
    const saved = await api.request<ArtifactVersion>(`/artifacts/${target.id}/revisions`, 'POST', {
      baseRevision: target.currentRevision,
      content: {
        kind: 'DOCUMENT',
        schemaVersion: '1.0',
        title,
        blocks: [
          {
            id: 'notes',
            kind: 'PARAGRAPH',
            text: text.trim(),
            evidenceRefs: concept.evidence
              .slice(0, 4)
              .map((card) => ({ id: card.chunkId, revision: card.revision })),
          },
        ],
      },
      inputRefs: concept.evidence.slice(0, 4).map((card) => ({
        kind: 'KNOWLEDGE_CHUNK',
        id: card.chunkId,
        revision: card.revision,
        contentHash: card.contentHash,
      })),
    });
    return { target, saved, value: text.trim() };
  }
  return (
    <section className="lesson-notes" aria-label="本节课堂笔记">
      <p>记下预测、发现和仍有疑问的地方。草稿保留在本机，保存后成为带课程来源的学习作品。</p>
      <ErrorNotice error={list.error} retry={list.reload} />
      <ErrorNotice error={version.error} retry={version.reload} />
      {!initial.current && (list.loading || version.loading) && (
        <Loading label="正在读取已保存笔记…" />
      )}
      <label>
        我的课堂笔记
        <textarea
          value={text}
          disabled={write.busy}
          maxLength={6000}
          rows={12}
          onChange={(event) => {
            setText(event.target.value);
            setNotice('');
          }}
          placeholder="我的预测是……验证后发现……我还想进一步确认……"
        />
      </label>
      <small className="muted">{text.length} / 6000</small>
      <ErrorNotice error={write.error} />
      <div className="row wrap">
        <button
          className="primary"
          disabled={write.busy || !initial.current || !text.trim() || text.trim() === savedText}
          onClick={() =>
            void write.run(save, ({ target, saved, value }) => {
              setCreated({ ...target, currentRevision: saved.revision });
              setSavedText(value);
              setText(value);
              setNotice(`已保存第 ${saved.revision} 版笔记`);
              refresh();
            })
          }
        >
          <Save size={15} />
          {write.busy ? '正在保存…' : '保存笔记'}
        </button>
        {artifact && (
          <button className="text-button" onClick={() => navigate('studio', artifact.id)}>
            <FileText size={15} />
            打开笔记作品
          </button>
        )}
      </div>
      {notice && <p role="status">{notice}</p>}
    </section>
  );
}
