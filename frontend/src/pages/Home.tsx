import { useMemo, useState } from 'react';
import {
  ArrowRight,
  ArrowUp,
  BookOpen,
  Check,
  Code2,
  Compass,
  FileText,
  GraduationCap,
  Layers,
  MessageCircle,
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

type Step = {
  conceptId: string;
  code: string;
  title: string;
  action: string;
  reason: string;
  exerciseId: string | null;
  readCompleted: boolean;
  independentCorrectFamilies: number;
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
  const path = useResource<{ steps: Step[] }>(`/workspaces/${workspace.id}/learning-path`, tick);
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
  const [query, setQuery] = useState('');
  const [group, setGroup] = useState('全部章节');
  const [settings, setSettings] = useState(false);
  const [materialPicker, setMaterialPicker] = useState(false);
  const materials = useResource<{
    items: { id: string; artifactId: string; title: string; excerpt: string; folder: string }[];
  }>(
    materialPicker && can('PRIVATE_DOCUMENT_LIBRARY')
      ? `/workspaces/${workspace.id}/materials?limit=100`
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
  const chosen = items.find((item) => item.id === intent.concept) || resume;
  const progress = new Map((path.data?.steps || []).map((step) => [step.conceptId, step]));
  const readCount = path.data?.steps.filter((step) => step.readCompleted).length || 0;
  const pending =
    runs.data?.filter(
      (run) => !['COMPLETED', 'FAILED', 'CANCELLED', 'PARTIAL'].includes(run.status),
    ) || [];
  const open = (id: string, scene: 'read' | 'practice' = 'read', exercise?: string) => {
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
        setPlan(result);
        refresh();
      },
    );
  };
  return (
    <div className={`learning-home ${catalog ? 'is-catalog' : ''}`}>
      {!catalog && (
        <>
          <section className="home-hero" aria-label="开始学习">
            <div className="hero-orbit" aria-hidden="true">
              <span>{'<T>'}</span>
              <i>思考</i>
              <i>验证</i>
              <i>创造</i>
            </div>
            <span className="hero-label">
              <Sparkles size={14} />
              你的互动学习工作台
            </span>
            <h1>把好奇，变成真正的理解。</h1>
            <p>从一个问题开始。和导师一起读、预测、动手，再做出属于你的学习作品。</p>
            <form
              className="goal-composer"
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
                value={intent.text}
                maxLength={600}
                rows={3}
                placeholder="今天想弄懂什么？例如：用篮球队名单讲讲泛型，先让我猜代码能不能编译。"
                onChange={(event) => setIntent({ ...intent, text: event.target.value })}
              />
              <div className="composer-context">
                <span className="context-chip">
                  <BookOpen size={13} />
                  {chosen ? `${chosen.code} · ${chosen.title}` : '正在读取课程'}
                </span>
                {!!intent.materialIds?.length && (
                  <span className="context-chip">
                    <FileText size={13} />
                    {intent.materialIds.length} 份参考资料
                  </span>
                )}
                <span className="context-chip">
                  <Compass size={13} />
                  {approaches.find(([id]) => id === intent.approach)?.[1]}
                </span>
              </div>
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
                    aria-expanded={settings}
                    onClick={() => setSettings(!settings)}
                  >
                    <SlidersHorizontal size={16} />
                    学习方式
                  </button>
                </div>
                <div>
                  <small>先查看大纲，由你决定何时开始</small>
                  <button
                    type="submit"
                    className="composer-send"
                    disabled={mutation.busy || !intent.text.trim() || !chosen}
                    aria-label="查看学习大纲"
                  >
                    {mutation.busy ? <span className="loading-dot" /> : <ArrowUp size={20} />}
                  </button>
                </div>
              </div>
              {settings && (
                <div className="composer-options">
                  <label>
                    本节章节
                    <select
                      value={chosen?.id || ''}
                      onChange={(event) => setIntent({ ...intent, concept: event.target.value })}
                    >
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
                  onClick={() => {
                    setIntent({ ...intent, text, approach: approach as CoursewareApproach });
                    document.getElementById('learning-intent')?.focus();
                  }}
                >
                  <Sparkles size={13} />
                  {title}
                </button>
              ))}
            </div>
          </section>
          <section className="home-continuation" aria-label="继续学习">
            <div className="section-heading">
              <div>
                <span className="eyebrow">为你接着安排</span>
                <h2>从这里继续</h2>
              </div>
              <button className="text-button" onClick={() => navigate('progress')}>
                学习记录 <ArrowRight size={15} />
              </button>
            </div>
            <div className="continuation-grid">
              <button
                className="continue-card"
                disabled={!resume}
                onClick={() => resume && open(resume.id)}
              >
                <div className="continue-visual">
                  <Code2 size={30} />
                  <span>{resume?.code || 'JAVA'}</span>
                </div>
                <div>
                  <span className="soft-tag">{last ? '继续上次课堂' : '开启第一节课堂'}</span>
                  <h3>{resume?.title || '正在读取课程…'}</h3>
                  <p>{workspace.title}</p>
                  <span className="continue-action">
                    进入课堂 <ArrowRight size={16} />
                  </span>
                </div>
              </button>
              <div className="learning-summary">
                <GraduationCap size={23} />
                <strong>
                  {readCount}
                  <small> / {items.length || '—'}</small>
                </strong>
                <span>章节已阅读</span>
                <div
                  className="tiny-progress"
                  role="progressbar"
                  aria-label="章节阅读进度"
                  aria-valuemin={0}
                  aria-valuemax={items.length || 1}
                  aria-valuenow={readCount}
                >
                  <i style={{ width: `${items.length ? (readCount / items.length) * 100 : 0}%` }} />
                </div>
                <p>阅读与独立掌握分别记录</p>
              </div>
              <button
                className="next-card"
                onClick={() => (pending.length ? navigate('agents') : navigate('projects'))}
              >
                <span className="icon-tile">
                  <Layers size={22} />
                </span>
                <h3>
                  {pending.length ? `${pending.length} 项任务正在继续` : '把理解做成一个作品'}
                </h3>
                <p>
                  {pending.length
                    ? '查看生成进度、已完成内容与后续操作'
                    : '从真实的 Java 问题出发，完成一次小型项目实训'}
                </p>
                <span className="continue-action">
                  {pending.length ? '查看任务' : '探索项目'}
                  <ArrowRight size={16} />
                </span>
              </button>
            </div>
          </section>
        </>
      )}
      <section className="course-catalog" aria-label="课程章节">
        <div className="section-heading">
          <div>
            <span className="eyebrow">JAVA · 泛型与类型安全</span>
            {catalog ? <h1>我的课堂</h1> : <h2>沿着好奇，继续探索</h2>}
            <p>在同一门课中，按自己的节奏完成讲解、实验与练习。</p>
          </div>
          <div className="catalog-tools">
            {!catalog && (
              <button className="text-button" onClick={() => navigate('courses')}>
                全部章节 <ArrowRight size={15} />
              </button>
            )}
            <label className="catalog-search">
              <Search size={16} />
              <input
                aria-label="搜索课程章节"
                placeholder="搜索知识点…"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
            </label>
          </div>
        </div>
        <div className="catalog-filters" role="group" aria-label="章节筛选">
          {['全部章节', '基础与建模', '通配符与边界', '进阶与应用', '待学习', '已读'].map(
            (label) => (
              <button key={label} aria-pressed={label === group} onClick={() => setGroup(label)}>
                {label}
              </button>
            ),
          )}
        </div>
        <ErrorNotice error={concepts.error} retry={concepts.reload} />
        <ErrorNotice error={path.error} retry={path.reload} />
        {concepts.loading && !items.length ? (
          <Loading label="正在打开你的课程…" />
        ) : (
          <div className="course-grid">
            {filtered.map((item) => {
              const step = progress.get(item.id);
              const index = items.indexOf(item);
              return (
                <article key={item.id} className={`course-card cover-${index % 6}`}>
                  <button
                    className="course-open"
                    onClick={() => open(item.id)}
                    aria-label={`进入课堂 ${item.code} ${item.title}`}
                  >
                    <div className="course-cover">
                      <span className="course-overline">TYPEFORGE / JAVA</span>
                      <span className="cover-symbol" aria-hidden="true">
                        {
                          ['<T>', '<? extends>', '<? super>', 'List<T>', 'T → R', '{ … }'][
                            index % 6
                          ]
                        }
                      </span>
                      <strong>{item.title}</strong>
                      <span className="cover-caption">先理解，再动手验证</span>
                      <span className="cover-number">{item.code}</span>
                    </div>
                    <div className="course-card-copy">
                      <span className="course-category">
                        第 {index + 1} 章 · {item.relatedExerciseIds.length} 道关联练习
                      </span>
                      <h3>{item.title}</h3>
                      <p>{item.evidence[0]?.title || '从规则与正反例开始理解'}</p>
                      <div className="course-card-bottom">
                        <span>
                          {step?.readCompleted ? (
                            <>
                              <Check size={13} />
                              已读
                            </>
                          ) : (
                            <>
                              <BookOpen size={13} />
                              待探索
                            </>
                          )}
                        </span>
                        <span>
                          {step && step.independentCorrectFamilies > 0
                            ? `${step.independentCorrectFamilies} 个独立正确样本`
                            : '进入课堂'}{' '}
                          <ArrowRight size={13} />
                        </span>
                      </div>
                    </div>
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
              <span className="eyebrow">每次学习，都留下成果</span>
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
                    onChange={(event) =>
                      setIntent({
                        ...intent,
                        materialIds: event.target.checked
                          ? [...(intent.materialIds || []), item.artifactId]
                          : intent.materialIds?.filter((id) => id !== item.artifactId),
                      })
                    }
                  />
                  <span>
                    <strong>{item.title}</strong>
                    <small>{item.excerpt.slice(0, 100)}</small>
                  </span>
                </label>
              ))}
            </div>
          ) : (
            <Empty title="还没有可引用的文档">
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
        <Dialog title="确认学习大纲" onClose={() => setPlan(null)}>
          <div className="dialog-heading">
            <span className="soft-tag">
              <Sparkles size={14} />
              已按当前课程依据编排
            </span>
            <button className="icon-button" aria-label="关闭学习大纲" onClick={() => setPlan(null)}>
              <X size={19} />
            </button>
          </div>
          <LessonOutline
            key={plan.id}
            plan={plan}
            onSaved={setPlan}
            onEnter={() => open(plan.conceptId)}
          />
          {can('STUDY_WORKFLOW') && (
            <CoursewareStudy key={`study-${plan.id}`} plan={plan} scope={scope} />
          )}
          <p className="outline-scope">
            <MessageCircle size={14} />
            查看大纲不会调用模型。点击“生成讲解课件”才会启动所选生成任务。
          </p>
        </Dialog>
      )}
    </div>
  );
}
