import { useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Blocks,
  Check,
  Code2,
  FileText,
  Flag,
  Play,
  Sparkles,
} from 'lucide-react';
import type { LearningPath } from '../learningRoute';
import { api } from '../api';
import { useWorkspace } from '../context';
import { useMutation, useResource, useSessionDraft } from '../hooks';
import { CompilePanel } from '../components/Compiler';
import { ConversationPanel } from './Tutor';
import { ErrorNotice } from '../components/ui';
import type { Artifact, ArtifactVersion, Attempt, Concept } from '../types';

const projects = [
  {
    id: 'roster',
    concept: 'G06',
    title: '一份类型安全的球队名单',
    description: '用泛型保护球队名单，找到继承关系与容器赋值之间的边界。',
    symbol: 'List<T>',
    goal: '让 add 与读取都保持正确类型，解释为什么 List<Guard> 不能直接当成 List<Player>。',
    code: 'import java.util.*;\n\npublic class Main {\n    static class Player { String name; Player(String name) { this.name = name; } }\n    static class Guard extends Player { Guard(String name) { super(name); } }\n    public static void main(String[] args) {\n        List<Guard> guards = new ArrayList<>();\n        guards.add(new Guard("Lin"));\n        // 任务：用安全的类型声明读取名单；尝试把下一行换成 List<Player>。\n        List<? extends Player> readable = guards;\n        System.out.println(readable.get(0).name);\n    }\n}\n',
    outcome: '能够对照两次编译或运行，解释容器赋值与元素继承的区别。',
  },
  {
    id: 'transfer',
    concept: 'G12',
    title: '设计一个安全的名单转移工具',
    description: '把生产者和消费者的约束，落实成一个可以运行的方法。',
    symbol: '? → ?',
    goal: '实现 copy 方法：从子类型列表读取，写入可以接收它的列表。',
    code: 'import java.util.*;\n\npublic class Main {\n    static <T> void copy(List<? extends T> from, List<? super T> to) {\n        // 任务：补全循环，再试着交换 extends 和 super。\n        for (T value : from) to.add(value);\n    }\n    public static void main(String[] args) {\n        List<Integer> source = List.of(7, 11);\n        List<Number> target = new ArrayList<>();\n        copy(source, target);\n        System.out.println(target);\n    }\n}\n',
    outcome: '用真实结果说明源和目标两端各自的读写约束。',
  },
  {
    id: 'box',
    concept: 'G02',
    title: '做一个可复用的泛型收藏盒',
    description: '从 String 与 Integer 两种内容出发，建立类型参数和复用之间的联系。',
    symbol: 'Box<T>',
    goal: '让同一个 Box 类安全保存不同类型，并在编译期拒绝不匹配的内容。',
    code: 'public class Main {\n    static class Box<T> {\n        private T value;\n        void set(T value) { this.value = value; }\n        T get() { return value; }\n    }\n    public static void main(String[] args) {\n        Box<String> music = new Box<>();\n        music.set("Piano");\n        // 任务：另建一个 Box<Integer>，再尝试 music.set(42)。\n        System.out.println(music.get());\n    }\n}\n',
    outcome: '同一份泛型类可以复用，错误写入由编译器检查。',
  },
];
const steps = ['理解目标', '先做预测', '动手实现', '运行验证', '解释原因', '独立练习', '整理复盘'];
export function Projects() {
  const context = useWorkspace();
  const { workspace, session, selection, navigate, tick, can } = context;
  const project = projects.find((item) => item.id === selection);
  const concepts = useResource<{ items: Concept[] }>(`/concepts?releaseId=${workspace.releaseId}`);
  const concept = concepts.data?.items.find((item) => item.code === project?.concept);
  const path = useResource<LearningPath>(
    project && can('LEARNING_PATH') ? `/workspaces/${workspace.id}/learning-path` : null,
    tick,
  );
  const recommendation = path.data?.steps.find((s) => s.conceptId === concept?.id);
  const [step, setStep] = useSessionDraft(
    `tf.project-step.${session.userId}.${workspace.id}.${project?.id || 'index'}`,
    0,
  );
  const [reflection, setReflection] = useSessionDraft(
    `tf.project-reflection.${session.userId}.${workspace.id}.${project?.id || 'index'}`,
    '',
  );
  const [discussion, setDiscussion] = useState<
    { lessonId: string; text: string; id: string } | undefined
  >();
  const [helper, setHelper] = useState(false);
  const attempts = useResource<Attempt[]>(
    project ? `/workspaces/${workspace.id}/attempts` : null,
    tick,
  );
  const write = useMutation();
  const [prepared, setPrepared] = useSessionDraft<Artifact | null>(
    `tf.project-artifact.${session.userId}.${workspace.id}.${project?.id || 'index'}`,
    null,
  );
  const independent =
    concept &&
    attempts.data?.some(
      (item) =>
        item.status === 'GRADED' &&
        item.score === item.maximum &&
        !item.hintLevel &&
        concept.relatedExerciseIds.includes(item.exerciseId),
    );
  const save = () =>
    void write.run(
      async () => {
        const artifact =
          prepared ||
          (await api.request<Artifact>(
            `/workspaces/${workspace.id}/artifacts`,
            'POST',
            { kind: 'DOCUMENT', title: `${project!.title} · 实训复盘`, goalId: null },
            { idempotent: true },
          ));
        setPrepared(artifact);
        const saved = await api.request<ArtifactVersion>(
          `/artifacts/${artifact.id}/revisions`,
          'POST',
          {
            baseRevision: artifact.currentRevision,
            content: {
              kind: 'DOCUMENT',
              schemaVersion: '1.0',
              title: `${project!.title} · 实训复盘`,
              blocks: [
                { id: crypto.randomUUID(), kind: 'HEADING', text: '我的任务', evidenceRefs: [] },
                {
                  id: crypto.randomUUID(),
                  kind: 'PARAGRAPH',
                  text: project!.goal,
                  evidenceRefs: [],
                },
                {
                  id: crypto.randomUUID(),
                  kind: 'HEADING',
                  text: '我的观察与解释',
                  evidenceRefs: (concept?.evidence || [])
                    .slice(0, 4)
                    .map((card) => ({ id: card.chunkId, revision: card.revision })),
                },
                {
                  id: crypto.randomUUID(),
                  kind: 'PARAGRAPH',
                  text: reflection.trim(),
                  evidenceRefs: [],
                },
              ],
            },
            inputRefs: (concept?.evidence || []).slice(0, 4).map((card) => ({
              kind: 'KNOWLEDGE_CHUNK',
              id: card.chunkId,
              revision: card.revision,
              contentHash: card.contentHash,
            })),
          },
        );
        return { ...artifact, currentRevision: saved.revision };
      },
      (artifact) => {
        setPrepared(artifact);
        navigate('studio', artifact.id);
      },
    );
  if (!project)
    return (
      <div className="projects-page">
        <header className="projects-hero">
          <span className="hero-label">
            <Blocks size={15} />
            在实践中，真正理解
          </span>
          <h1>做出一个能运行的小作品。</h1>
          <p>明确目标，做出预测，修改代码，再用结果解释你的选择。导师和你一起完成。</p>
        </header>
        <div className="project-grid">
          {projects.map((item, index) => (
            <article className={`project-card cover-${index + 1}`} key={item.id}>
              <div className="project-cover">
                <span>{item.symbol}</span>
                <small>JAVA LAB / 0{index + 1}</small>
              </div>
              <div>
                <span className="soft-tag">{item.concept} · 7 个学习步骤</span>
                <h2>{item.title}</h2>
                <p>{item.description}</p>
                <button className="primary" onClick={() => navigate('projects', item.id)}>
                  开始项目 <ArrowRight size={16} />
                </button>
              </div>
            </article>
          ))}
        </div>
        <div className="project-explanation">
          <Flag size={22} />
          <div>
            <h3>每一步都留给你亲自判断</h3>
            <p>
              项目步骤是学习提示。程序结果由隔离运行服务返回，独立练习由正式判分确认，复盘保存到自己的作品中。
            </p>
          </div>
        </div>
      </div>
    );
  return (
    <div className="project-workbench" key={project.id}>
      <header className="project-top">
        <button
          className="icon-button"
          aria-label="返回项目列表"
          onClick={() => navigate('projects')}
        >
          <ArrowLeft size={19} />
        </button>
        <div>
          <small>JAVA 项目实训 · {project.concept}</small>
          <h1>{project.title}</h1>
        </div>
        <button aria-pressed={helper} onClick={() => setHelper(!helper)}>
          <Sparkles size={16} />
          {helper ? '收起导师' : '项目导师'}
        </button>
      </header>
      <nav className="project-steps" aria-label="项目学习步骤">
        {steps.map((title, index) => (
          <button
            key={title}
            aria-current={step === index ? 'step' : undefined}
            onClick={() => setStep(index)}
          >
            <span>{index + 1}</span>
            {title}
          </button>
        ))}
      </nav>
      <div className={`project-layout ${helper ? 'with-mentor' : ''}`}>
        <div>
          <section className="project-task">
            <span className="eyebrow">
              {String(step + 1).padStart(2, '0')} / {steps.length} · {steps[step]}
            </span>
            <h2>{project.goal}</h2>
            <p>
              {step < 2
                ? '先读代码，预测输出。如果把类型声明换成另一个类型，你认为哪里会被编译器拒绝？'
                : step < 4
                  ? '先运行原始程序，再只修改一处。保留两次结果，比较源码、诊断与输出。'
                  : step < 6
                    ? '用自己的话解释差异，再完成本节的一道独立练习。'
                    : project.outcome}
            </p>
            <div className="row wrap">
              <button disabled={!step} onClick={() => setStep(step - 1)}>
                上一步
              </button>
              <button onClick={() => setStep(Math.min(6, step + 1))} disabled={step === 6}>
                下一步 <ArrowRight size={14} />
              </button>
              {concept && (
                <button
                  className="text-button"
                  onClick={() =>
                    context.openClassroom?.(
                      concept.id,
                      'practice',
                      recommendation?.exerciseId || concept.relatedExerciseIds[0],
                    )
                  }
                >
                  {recommendation && !recommendation.freshExercise ? '巩固练习' : '独立练习'}{' '}
                  <ArrowRight size={14} />
                </button>
              )}
            </div>
          </section>
          {concept && (
            <div className="lesson-forward">
              <button type="button" onClick={() => context.openClassroom?.(concept.id, 'read')}>
                回到讲义 · {concept.title}
              </button>
              <button type="button" onClick={() => context.openClassroom?.(concept.id, 'review')}>
                复盘本节作答
              </button>
              {can('TUTOR_EVIDENCE_ONLY') && (
                <button
                  type="button"
                  onClick={() => {
                    setHelper(true);
                    setDiscussion({
                      lessonId: concept.id,
                      id: crypto.randomUUID(),
                      text:
                        '我在做「' +
                        project.title +
                        '」，当前是「' +
                        steps[step] +
                        '」。请围绕' +
                        project.goal +
                        '给我一个能自己验证的提示，保留实现步骤让我完成。',
                    });
                  }}
                >
                  请导师指导这一步
                </button>
              )}
            </div>
          )}
          <CompilePanel
            key={project.id}
            initialConceptCode={project.concept}
            initialLessonExample={{
              id: `project-${project.id}`,
              title: project.title,
              code: project.code,
            }}
            onDiscuss={(text) => {
              if (concept) {
                setDiscussion({ lessonId: concept.id, text, id: crypto.randomUUID() });
                setHelper(true);
              }
            }}
          />
          <section className="project-reflection">
            <div className="section-heading">
              <h2>把观察整理成自己的解释</h2>
              <span className="soft-tag">
                {independent ? (
                  <>
                    <Check size={13} />
                    已有本节正确作答
                  </>
                ) : (
                  '独立练习待完成'
                )}
              </span>
            </div>
            <label className="sr-only" htmlFor="project-reflection">
              实训复盘
            </label>
            <textarea
              disabled={write.busy}
              id="project-reflection"
              value={reflection}
              rows={6}
              maxLength={4000}
              onChange={(event) => setReflection(event.target.value)}
              placeholder="我原先预测……实际结果是……我修改了……现在我认为这条规则适用于……"
            />
            <ErrorNotice error={write.error} />
            <button className="primary" disabled={write.busy || !reflection.trim()} onClick={save}>
              <FileText size={16} />
              {write.busy ? '正在保存…' : '保存为复盘作品'}
            </button>
          </section>
        </div>
        {helper && concept && (
          <aside className="project-mentor">
            <div className="mentor-title">
              <span className="mentor-avatar">
                <Sparkles size={20} />
              </span>
              <div>
                <h2>项目导师</h2>
                <p>围绕当前代码与任务</p>
              </div>
            </div>
            <ConversationPanel
              key={project.id}
              lesson={concept}
              discussion={discussion}
              onDiscussionLoaded={() => setDiscussion(undefined)}
            />
          </aside>
        )}
      </div>
      {!can('UNTRUSTED_CODE_EXECUTION') && (
        <p className="muted">
          当前未开启程序运行，可先进行类型预测与阅读；实际运行将在隔离服务就绪后启用。
        </p>
      )}
    </div>
  );
}
