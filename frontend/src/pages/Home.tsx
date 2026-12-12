import { Landscape } from '../components/Landscape';
import { Syntax } from '../components/Code';
import {
  Boxes,
  ShieldCheck,
  Braces,
  CodeXml,
  WandSparkles,
  EqualNot,
  ArrowUpToLine,
  Layers3,
  CircleHelp,
  ArrowUpRight,
  ArrowDownRight,
  ArrowLeftRight,
  Scan,
  Eraser,
  ListTree,
  TriangleAlert,
  Rows3,
  LayoutGrid,
  Lightbulb,
  NotebookText,
} from 'lucide-react';
import { ChoiceRail } from '../components/Interaction';
import { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  ArrowUp,
  BookOpen,
  Check,
  Compass,
  FileText,
  Plus,
  Search,
  SlidersHorizontal,
  Sparkles,
  X,
} from 'lucide-react';
import { api } from '../api';
import { artifactLabel } from '../artifactLabel';
import { useWorkspace } from '../context';
import { useMutation, useResource, useSessionDraft } from '../hooks';
import { readSaved, writeSaved } from '../state';
import { Dialog, Empty, ErrorNotice, Loading } from '../components/ui';
import { LessonOutline } from '../components/LessonOutline';
import { CoursewareStudy } from '../components/CoursewareStudy';
import type { Artifact, Concept, CoursewareApproach, PersonalCourseware, Run } from '../types';

import type { ClassroomScene } from '../context';
import { RouteControls } from '../components/RouteControls';
import {
  openStep,
  sceneNames,
  stepLabel,
  suggestTopics,
  saveRoute,
  type LearningPath,
  type Bookmark,
} from '../learningRoute';

const glyphs: Record<string, typeof Braces> = {
  G01: ShieldCheck,
  G02: Boxes,
  G03: Braces,
  G04: CodeXml,
  G05: WandSparkles,
  G06: EqualNot,
  G07: ArrowUpToLine,
  G08: Layers3,
  G09: CircleHelp,
  G10: ArrowUpRight,
  G11: ArrowDownRight,
  G12: ArrowLeftRight,
  G13: Scan,
  G14: Eraser,
  G15: ListTree,
  G16: TriangleAlert,
};
type Intent = {
  text: string;
  interest: string;
  concept: string;
  approach: CoursewareApproach;
  materialIds?: string[];
};
const approaches = [
  ['AUTO', '按我的学习记录', '连接已有阅读和作答'],
  ['EXAMPLE_FIRST', '先看代码', '从实例理解规则'],
  ['GUIDED', '分步引导', '先预测，再核对'],
  ['CHALLENGE', '挑战与迁移', '用新的情境检验理解'],
] as const;
const artNames: Record<string, string> = {
  DOCUMENT: '学习文稿',
  SLIDES: '演示课件',
  NOTEBOOK: '复练笔记',
  DIAGRAM: '关系图',
  INTERACTION: '互动作品',
};
export function Home({ catalog = false }: { catalog?: boolean }) {
  const { workspace, session, tick, can, navigate, openClassroom, refresh } = useWorkspace();
  const scope = `${session.userId}.${workspace.id}.${workspace.releaseId}`;
  const concepts = useResource<{ items: Concept[] }>(`/concepts?releaseId=${workspace.releaseId}`);
  const path = useResource<LearningPath>(`/workspaces/${workspace.id}/learning-path`, tick);
  const artifacts = useResource<Artifact[]>(`/workspaces/${workspace.id}/artifacts`, tick);
  const runs = useResource<Run[]>(
    can('STUDY_WORKFLOW') ? `/workspaces/${workspace.id}/agent-runs` : null,
    tick,
  );
  const [intent, setIntent] = useSessionDraft<Intent>(`tf.home-intent.${scope}`, {
    text: '',
    interest: '',
    concept: '',
    approach: 'AUTO',
  });
  useEffect(() => {
    const outside = (event: Event) => {
      const target = event.target;
      for (const d of document.querySelectorAll<HTMLDetailsElement>(
        '.study-start :is(.goal-inspiration,.more-steps)[open]',
      )) {
        if (target instanceof Node && !d.contains(target)) d.open = false;
      }
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      const open = document.querySelector<HTMLDetailsElement>(
        '.study-start :is(.goal-inspiration,.more-steps)[open]',
      );
      if (open) {
        open.open = false;
        open.querySelector('summary')?.focus();
      }
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('focusin', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('focusin', outside);
      document.removeEventListener('keydown', escape);
    };
  }, []);
  const [query, setQuery] = useState('');
  const [cards, setCards] = useState(() => readSaved<boolean>('tf.catalog.cards', false) === true);
  const [group, setGroup] = useState('全部章节');
  const [settings, setSettings] = useState(false);
  const [materialSearch, setMaterialSearch] = useState('');
  const [chosenSources, setChosenSources] = useSessionDraft<Record<string, string>>(
    'tf.home-sources.' + scope,
    {},
  );
  const [linkRoute, setLinkRoute] = useState(true);
  const [previewRevision, setPreviewRevision] = useState<number>();
  const [previewTargets, setPreviewTargets] = useState<string[]>([]);
  const [materialPicker, setMaterialPicker] = useState(false);
  const materials = useResource<{
    items: { id: string; artifactId: string; title: string; excerpt: string; folder: string }[];
  }>(
    materialPicker && can('PRIVATE_DOCUMENT_LIBRARY')
      ? `/workspaces/${workspace.id}/materials?limit=100${materialSearch.trim() ? '&q=' + encodeURIComponent(materialSearch.trim()) : ''}`
      : null,
    tick,
  );
  const [plan, setPlan] = useState<PersonalCourseware | null>(null);
  const mutation = useMutation();
  const items = concepts.data?.items || [];
  const last = readSaved<string>(`tf.classroom.last.${scope}`, '');
  const resume =
    items.find((item) => item.id === last) ||
    items.find((item) => item.id === path.data?.steps[0]?.conceptId) ||
    items[0];
  const matches = useMemo(() => suggestTopics(intent.text, items), [intent.text, concepts.data]);
  const manual = items.find((item) => item.id === intent.concept);
  const chosen = manual || matches[0] || resume;
  const settingsData = path.data?.settings;
  const next = path.data?.steps[0];
  const mark = settingsData?.bookmark;
  const local = readSaved<Bookmark | null>('tf.classroom.return.' + scope, null);
  const recent =
    local &&
    items.some((item) => item.id === local.conceptId) &&
    Object.hasOwn(sceneNames, local.scene)
      ? local
      : null;
  const returnTo = mark || recent;
  const lastTopic = items.find((item) => item.id === returnTo?.conceptId) || resume;
  const routeSave = useMutation();
  const removeMaterial = (id: string) =>
    setIntent({ ...intent, materialIds: intent.materialIds?.filter((x) => x !== id) });

  const progress = new Map((path.data?.steps || []).map((step) => [step.conceptId, step]));
  const readCount = path.data?.steps.filter((step) => step.readCompleted).length || 0;
  const pending =
    runs.data?.filter(
      (run) => !['COMPLETED', 'FAILED', 'CANCELLED', 'PARTIAL'].includes(run.status),
    ) || [];
  const open = (id: string, scene: ClassroomScene = 'read', exercise?: string) => {
    writeSaved(`tf.classroom.last.${scope}`, id);
    if (openClassroom) openClassroom(id, scene, exercise);
    else navigate('learn', id);
  };
  const filtered = useMemo(
    () =>
      items.filter(
        (item, index) =>
          `${item.code} ${item.title} ${item.evidence.map((e) => e.title).join(' ')}`
            .toLowerCase()
            .includes(query.toLowerCase()) &&
          (group === '全部章节' ||
            (group === '已读' && progress.get(item.id)?.readCompleted) ||
            (group === '待学习' && !progress.get(item.id)?.readCompleted) ||
            (group === '基础与建模' && index < 6) ||
            (group === '通配符与边界' && index >= 6 && index < 12) ||
            (group === '进阶与应用' && index >= 12)),
      ),
    [items, query, group, path.data],
  );
  const enterPlan = () => {
    if (!plan || routeSave.busy) return;
    if (!settingsData || !linkRoute) {
      open(plan.conceptId);
      return;
    }
    if (previewRevision !== settingsData.revision) return;
    void routeSave.run(
      () =>
        saveRoute(workspace.id, {
          ...settingsData,
          targetIds: previewTargets,
          bookmark: { conceptId: plan.conceptId, scene: 'read', exerciseId: null },
        }),
      () => {
        refresh();
        open(plan.conceptId);
      },
    );
  };
  const preview = () => {
    if (!chosen || !intent.text.trim()) return;
    void mutation.run(
      async () => {
        const snapshot = await api.request<{ id: string }>(
          `/workspaces/${workspace.id}/context`,
          'POST',
          { artifactIds: intent.materialIds || [] },
        );
        return api.request<PersonalCourseware>(
          `/workspaces/${workspace.id}/courseware/${chosen.id}`,
          'POST',
          {
            snapshotId: snapshot.id,
            approach: intent.approach,
            brief: { interest: intent.interest.trim(), requirements: intent.text.trim() },
          },
          { idempotent: true },
        );
      },
      (result) => {
        const proposed = manual ? [manual.id] : matches.map((item) => item.id);
        routeSave.clearError();
        setPreviewRevision(settingsData?.revision);
        setPreviewTargets(proposed.length ? proposed : [result.conceptId]);
        setLinkRoute(!!proposed.length);
        setPlan(result);
        refresh();
      },
    );
  };
  return (
    <div className={`learning-home ${catalog ? 'is-catalog' : ''}`}>
      {!catalog && (
        <div className="study-start">
          <section className="home-hero" aria-label="开始学习">
            <div className="study-title">
              <h1>今天想学什么？</h1>
            </div>
            <form
              className="goal-composer"
              data-compact={
                !settings &&
                !intent.text &&
                !intent.materialIds?.length &&
                !manual &&
                intent.approach === 'AUTO'
              }
              onSubmit={(event) => {
                event.preventDefault();
                preview();
              }}
            >
              <label className="sr-only" htmlFor="learning-intent">
                描述你的学习目标
              </label>
              <textarea
                id="learning-intent"
                aria-keyshortcuts="Control+Enter Meta+Enter"
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    if (!mutation.busy) e.currentTarget.form?.requestSubmit();
                  }
                }}
                value={intent.text}
                maxLength={600}
                rows={1}
                placeholder="输入学习目标…"
                onChange={(event) => setIntent({ ...intent, text: event.target.value })}
              />
              {(intent.text.trim() ||
                manual ||
                !!intent.materialIds?.length ||
                intent.approach !== 'AUTO') && (
                <div className="composer-context">
                  <button
                    type="button"
                    className="context-chip topic-switch"
                    onClick={() => setSettings(true)}
                    aria-label="修改目标章节"
                  >
                    <BookOpen size={13} />
                    {chosen ? `${chosen.code} · ${chosen.title}` : '正在读取课程'}
                  </button>
                  {manual && (
                    <button
                      type="button"
                      className="context-chip"
                      onClick={() => setIntent({ ...intent, concept: '' })}
                    >
                      自动选章
                    </button>
                  )}
                  {!manual &&
                    matches.slice(1, 4).map((item) => (
                      <button
                        type="button"
                        className="context-chip"
                        key={item.id}
                        onClick={() => setIntent({ ...intent, concept: item.id })}
                      >
                        换到 {item.title}
                      </button>
                    ))}
                  {intent.materialIds?.map((id) => (
                    <button
                      type="button"
                      key={id}
                      className="context-chip"
                      onClick={() => removeMaterial(id)}
                      aria-label={'移除参考资料 ' + (chosenSources[id] || '文档')}
                    >
                      <FileText size={13} />
                      {chosenSources[id] || '参考资料'}
                      <X size={12} />
                    </button>
                  ))}

                  <span className="context-chip">
                    <Compass size={13} />
                    {approaches.find(([id]) => id === intent.approach)?.[1]}
                  </span>
                </div>
              )}
              {intent.text.trim() && !manual && !matches.length && chosen && (
                <small className="auto-note">暂用「{chosen.title}」，可切换章节。</small>
              )}
              <div className="composer-toolbar">
                <div>
                  <button
                    type="button"
                    className="icon-button"
                    title="选择学习材料"
                    aria-label="选择参考资料"
                    onClick={() => setMaterialPicker(true)}
                  >
                    <Plus size={19} />
                  </button>
                  <button
                    type="button"
                    className="composer-settings"
                    aria-label="学习方式"
                    title="学习方式"
                    aria-expanded={settings}
                    onClick={() => setSettings(!settings)}
                  >
                    <SlidersHorizontal size={16} />
                    <span>学习方式</span>
                  </button>
                </div>
                <div>
                  {intent.text.trim() && <small>查看大纲</small>}
                  <button
                    type="submit"
                    className="composer-send"
                    disabled={mutation.busy || !intent.text.trim() || !chosen}
                    aria-label="查看学习大纲"
                    title="查看学习大纲 · Ctrl / ⌘ + Enter"
                  >
                    {mutation.busy ? <span className="loading-dot" /> : <ArrowUp size={20} />}
                  </button>
                </div>
              </div>
              {settings && (
                <div className="composer-options">
                  <label>
                    目标章节
                    <select
                      value={manual?.id || ''}
                      onChange={(event) => setIntent({ ...intent, concept: event.target.value })}
                    >
                      <option value="">自动选择 · {chosen?.title}</option>
                      {items.map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.code} · {item.title}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    熟悉的兴趣或情境
                    <input
                      value={intent.interest}
                      maxLength={160}
                      placeholder="例如篮球、天文、音乐"
                      onChange={(event) => setIntent({ ...intent, interest: event.target.value })}
                    />
                  </label>
                  <div className="approach-options">
                    {approaches.map(([id, title, note]) => (
                      <button
                        key={id}
                        type="button"
                        aria-pressed={intent.approach === id}
                        onClick={() => setIntent({ ...intent, approach: id })}
                      >
                        <span>
                          {title}
                          {intent.approach === id && <Check size={14} />}
                        </span>
                        <small>{note}</small>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </form>
            <ErrorNotice error={mutation.error} />
            <details className="goal-inspiration">
              <summary>
                <Lightbulb size={15} />
                灵感
              </summary>
              <div className="prompt-suggestions">
                {[
                  ['先预测再验证', '先让我预测代码的编译结果，再用反例解释为什么。', 'GUIDED'],
                  [
                    '用我的兴趣讲解',
                    '用一个熟悉的生活情境讲清类型关系，并给我一个迁移练习。',
                    'EXAMPLE_FIRST',
                  ],
                  ['整理复习课件', '把本节规则、易错点和正反例整理成可以复习的课件。', 'AUTO'],
                ].map(([title, text, approach]) => (
                  <button
                    key={title}
                    onClick={(event) => {
                      setIntent({
                        ...intent,
                        text: intent.text.includes(text)
                          ? intent.text
                          : [intent.text.trim(), text].filter(Boolean).join(' ').slice(0, 600),
                        approach: approach as CoursewareApproach,
                      });
                      event.currentTarget.closest('details')?.removeAttribute('open');
                      document.getElementById('learning-intent')?.focus();
                    }}
                  >
                    {approach === 'GUIDED' ? (
                      <Lightbulb size={15} />
                    ) : approach === 'EXAMPLE_FIRST' ? (
                      <Sparkles size={15} />
                    ) : (
                      <NotebookText size={15} />
                    )}
                    {title}
                  </button>
                ))}
              </div>
            </details>
          </section>
          <section className="home-continuation" aria-label="继续学习">
            <div className="section-heading">
              <h2>学习路线</h2>
              <div className="route-tools">
                {settingsData && (
                  <RouteControls settings={settingsData} items={items} onReload={path.reload} />
                )}
                <button className="text-button" onClick={() => navigate('progress')}>
                  学习记录 <ArrowRight size={14} />
                </button>
              </div>
            </div>
            <div className="next-action">
              <Landscape />
              <div>
                {next ? (
                  <>
                    <small>
                      {next.due
                        ? '已到复习时间'
                        : next.focus === 'FOUNDATION'
                          ? '先补基础'
                          : '建议下一步'}
                    </small>
                    <h3>
                      {next.code} · {next.title}
                    </h3>
                  </>
                ) : path.loading ? (
                  <small>正在读取学习路线…</small>
                ) : resume ? (
                  <h3>
                    {resume.code} · {resume.title}
                  </h3>
                ) : (
                  <small>暂无可用章节</small>
                )}
              </div>
              <button
                className="primary"
                type="button"
                disabled={!next && (path.loading || !resume)}
                onClick={() => {
                  if (next) openStep(open, next);
                  else if (resume) open(resume.id);
                }}
              >
                {!next || next.destination === 'read' ? '进入课堂' : stepLabel(next)}
                <ArrowRight size={15} />
              </button>
            </div>
            {(returnTo || last) && lastTopic && (
              <div className="last-route">
                <button
                  className="text-button"
                  onClick={() =>
                    open(lastTopic.id, returnTo?.scene, returnTo?.exerciseId || undefined)
                  }
                >
                  <BookOpen size={15} />
                  {mark ? '回到续学点' : '继续上次课堂'} · {lastTopic.title} ·{' '}
                  {sceneNames[returnTo?.scene || 'read']} <ArrowRight size={14} />
                </button>
                {mark &&
                  recent &&
                  (mark.conceptId !== recent.conceptId ||
                    mark.scene !== recent.scene ||
                    mark.exerciseId !== recent.exerciseId) && (
                    <button
                      className="text-button"
                      onClick={() =>
                        open(recent.conceptId, recent.scene, recent.exerciseId || undefined)
                      }
                    >
                      本机上次 · {items.find((c) => c.id === recent.conceptId)?.title} ·{' '}
                      {sceneNames[recent.scene]}
                    </button>
                  )}
              </div>
            )}
            <details className="more-steps">
              <summary>更多活动{pending.length > 0 ? ' · ' + pending.length : ''}</summary>
              <div className="route-trail" aria-label="可选学习活动">
                {next && <p className="route-reason">{next.reason}</p>}
                {(path.data?.steps || [])
                  .filter((s) => s !== next && s.conceptId !== next?.conceptId)
                  .slice(0, 3)
                  .map((s) => (
                    <button key={s.conceptId} onClick={() => openStep(open, s)}>
                      <span>
                        {s.focus === 'TARGET' ? '目标' : s.action === 'REPAIR' ? '订正' : s.code}
                      </span>
                      {s.title}
                    </button>
                  ))}
                <button onClick={() => navigate(pending.length ? 'agents' : 'projects')}>
                  {pending.length ? pending.length + ' 项进行中的任务' : '项目实训'}{' '}
                  <ArrowRight size={14} />
                </button>
              </div>
            </details>
          </section>
        </div>
      )}
      <section className="course-catalog" aria-label="课程章节">
        <div className="section-heading">
          <div>
            {catalog ? <h1>我的课堂</h1> : <h2>课程章节</h2>}
            <p>
              已读 {readCount} / {items.length} 节{' '}
              <span>
                {' '}
                · {path.data?.steps.filter((s) => s.independentCorrectFamilies > 0).length ||
                  0}{' '}
                节有独立答对记录
              </span>
            </p>
          </div>
          <div className="catalog-tools">
            <button
              className="toggle-index icon-button"
              title={cards ? '切换到列表' : '切换到卡片'}
              aria-label={cards ? '切换到列表' : '切换到卡片'}
              onClick={() => {
                writeSaved('tf.catalog.cards', !cards);
                setCards(!cards);
              }}
            >
              {cards ? <Rows3 size={17} /> : <LayoutGrid size={17} />}
            </button>
            {!catalog && (
              <button className="text-button" onClick={() => navigate('courses')}>
                全部章节 <ArrowRight size={15} />
              </button>
            )}
            <label className="catalog-search">
              <Search size={16} />
              <input
                type="search"
                aria-label="搜索课程章节"
                placeholder="搜索知识点…"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
            </label>
          </div>
        </div>
        <ChoiceRail className="catalog-filters" label="章节筛选">
          {['全部章节', '基础与建模', '通配符与边界', '进阶与应用', '待学习', '已读'].map(
            (label) => (
              <button key={label} aria-pressed={label === group} onClick={() => setGroup(label)}>
                {label}
              </button>
            ),
          )}
        </ChoiceRail>
        <ErrorNotice error={concepts.error} retry={concepts.reload} />
        <ErrorNotice error={path.error} retry={path.reload} />
        {concepts.loading && !items.length ? (
          <Loading label="正在打开你的课程…" />
        ) : (
          <div className={'course-grid ' + (cards ? 'tile-index' : 'row-index')}>
            {filtered.map((item) => {
              const step = progress.get(item.id);
              const index = items.indexOf(item);
              const Icon = glyphs[item.code] || BookOpen;
              const previewCode = item.companion?.examples[0]?.code
                .split('\n')
                .map((line) => line.trim())
                .find(
                  (line) =>
                    line.includes('<') && !line.startsWith('//') && !line.startsWith('import'),
                );
              return (
                <article key={item.id} className={`course-card cover-${index % 6}`}>
                  <button
                    className="course-open"
                    onClick={() => open(item.id)}
                    aria-label={`进入课堂 ${item.code} ${item.title}`}
                  >
                    <span className="chapter-emblem" aria-hidden="true">
                      <Icon size={21} strokeWidth={1.75} />
                    </span>
                    <span className="chapter-code">{item.code}</span>
                    <span className="chapter-copy">
                      <strong>{item.title}</strong>
                      <span>{item.evidence[0]?.title || '从规则与正反例开始理解'}</span>
                    </span>
                    <span className="chapter-snippet">
                      {previewCode ? (
                        <code>
                          <Syntax source={previewCode} />
                        </code>
                      ) : null}
                    </span>
                    <span className="chapter-count">{item.relatedExerciseIds.length} 道练习</span>
                    <span
                      className="chapter-state"
                      data-read={!!step?.readCompleted}
                      data-due={!!step?.due}
                    >
                      {step?.due ? (
                        '到期复习'
                      ) : step?.action === 'REPAIR' ? (
                        '待订正'
                      ) : step?.independentCorrectFamilies ? (
                        <>
                          <Check size={14} />
                          {step.independentCorrectFamilies} 组独立答对
                        </>
                      ) : step?.readCompleted ? (
                        <>
                          <Check size={14} />
                          已读
                        </>
                      ) : !step ? (
                        '—'
                      ) : (
                        '待学习'
                      )}
                    </span>
                    <ArrowRight className="chapter-enter" size={16} />
                  </button>
                </article>
              );
            })}
          </div>
        )}
        {!concepts.loading && !concepts.error && !filtered.length && (
          <Empty title="没有匹配的章节">换一个关键词或筛选条件。</Empty>
        )}
      </section>
      {!catalog && !!artifacts.data?.length && (
        <section className="recent-artifacts">
          <div className="section-heading">
            <div>
              <h2>最近的作品</h2>
            </div>
            <button className="text-button" onClick={() => navigate('studio')}>
              所有作品 <ArrowRight size={15} />
            </button>
          </div>
          <div className="artifact-tiles">
            {artifacts.data.slice(0, 4).map((item) => (
              <button key={item.id} onClick={() => navigate('studio', item.id)}>
                <span className="artifact-symbol">
                  <FileText size={25} />
                </span>
                <div>
                  <small>
                    {artNames[item.kind] || '学习作品'} · 第 {item.currentRevision} 版
                  </small>
                  <h3>{artifactLabel(item.title)}</h3>
                </div>
                <ArrowRight size={17} />
              </button>
            ))}
          </div>
        </section>
      )}
      {materialPicker && (
        <Dialog title="选择参考资料" onClose={() => setMaterialPicker(false)}>
          <div className="dialog-heading">
            <h2>为本次学习添加资料</h2>
            <button
              className="icon-button"
              aria-label="关闭资料选择"
              onClick={() => setMaterialPicker(false)}
            >
              <X size={18} />
            </button>
          </div>
          <p className="muted small">
            最多选择 4 份。讲解生成时会读取冻结版本的正文摘录；课程规则仍以已发布来源为准。
          </p>
          <input
            type="search"
            aria-label="查找参考资料"
            placeholder="搜索标题和正文"
            maxLength={100}
            value={materialSearch}
            onChange={(e) => setMaterialSearch(e.target.value)}
          />
          <ErrorNotice error={materials.error} retry={materials.reload} />
          {materials.loading ? (
            <Loading />
          ) : materials.data?.items.length ? (
            <div className="material-picker-list">
              {materials.data.items.map((item) => (
                <label key={item.id}>
                  <input
                    type="checkbox"
                    checked={intent.materialIds?.includes(item.artifactId) || false}
                    disabled={
                      !intent.materialIds?.includes(item.artifactId) &&
                      (intent.materialIds?.length || 0) >= 4
                    }
                    onChange={(event) => {
                      if (event.target.checked)
                        setChosenSources({ ...chosenSources, [item.artifactId]: item.title });
                      setIntent({
                        ...intent,
                        materialIds: event.target.checked
                          ? [...(intent.materialIds || []), item.artifactId]
                          : intent.materialIds?.filter((id) => id !== item.artifactId),
                      });
                    }}
                  />
                  <span>
                    <strong>{item.title}</strong>
                    <small>{item.excerpt.slice(0, 100)}</small>
                  </span>
                </label>
              ))}
            </div>
          ) : (
            <Empty title={materialSearch ? '未找到匹配的资料' : '还没有可引用的文档'}>
              先上传 TXT、Markdown、DOCX 或文字型 PDF，再回到这里选择。
            </Empty>
          )}
          <div className="row spread">
            <button
              onClick={() => {
                setMaterialPicker(false);
                navigate('library');
              }}
            >
              管理与上传资料
            </button>
            <button className="primary" onClick={() => setMaterialPicker(false)}>
              确定{intent.materialIds?.length ? ` · ${intent.materialIds.length} 份` : ''}
            </button>
          </div>
        </Dialog>
      )}
      {plan && (
        <Dialog
          title="确认学习大纲"
          onClose={() => {
            if (!routeSave.busy) setPlan(null);
          }}
        >
          <div className="dialog-heading">
            <span className="soft-tag">
              <Sparkles size={14} />
              已按当前课程依据编排
            </span>
            <button
              className="icon-button"
              aria-label="关闭学习大纲"
              disabled={routeSave.busy}
              onClick={() => setPlan(null)}
            >
              <X size={19} />
            </button>
          </div>
          {settingsData && (
            <>
              <label className="link-route">
                <input
                  type="checkbox"
                  disabled={routeSave.busy}
                  checked={linkRoute}
                  onChange={(e) => setLinkRoute(e.target.checked)}
                />
                进入时设为学习目标和续学点 ·{' '}
                {previewTargets
                  .map((id) => items.find((item) => item.id === id)?.title)
                  .join(' → ')}
              </label>
              {linkRoute && previewRevision !== settingsData.revision && (
                <div role="alert">
                  路线已更新。取消勾选可保留最新路线，或
                  <button
                    type="button"
                    onClick={() => {
                      routeSave.clearError();
                      setPreviewRevision(settingsData.revision);
                    }}
                  >
                    确认用此大纲更新目标和续学点
                  </button>
                </div>
              )}
              {routeSave.busy && <p role="status">正在保存路线…</p>}
              <ErrorNotice error={routeSave.error} retry={path.reload} />
            </>
          )}
          <LessonOutline
            key={plan.id}
            plan={plan}
            onSaved={setPlan}
            onEnter={
              routeSave.busy ||
              (linkRoute && settingsData && previewRevision !== settingsData.revision)
                ? undefined
                : enterPlan
            }
          />
          {can('STUDY_WORKFLOW') && (
            <CoursewareStudy key={`study-${plan.id}`} plan={plan} scope={scope} />
          )}
        </Dialog>
      )}
    </div>
  );
}
