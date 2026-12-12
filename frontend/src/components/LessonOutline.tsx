import { useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  Code2,
  FileText,
  GripVertical,
  Layers,
  RotateCcw,
  X,
} from 'lucide-react';
import { lessonText } from '../lessonText';
import { api } from '../api';
import { useMutation, useUnsavedChanges } from '../hooks';
import type { PersonalCourseware } from '../types';
import { ErrorNotice } from './ui';

const kindNames: Record<string, string> = {
  READ: '讲解',
  PREDICT: '预测',
  EXAMPLE: '代码',
  PRACTICE: '练习',
  REFLECT: '复盘',
};
export function LessonOutline({
  plan,
  onSaved,
  onEnter,
}: {
  plan: PersonalCourseware;
  onSaved: (plan: PersonalCourseware) => void;
  onEnter?: () => void;
}) {
  const [keys, setKeys] = useState(plan.scenes.map((scene) => scene.key));
  const dirty = keys.join('|') !== plan.scenes.map((scene) => scene.key).join('|');
  const write = useMutation();
  useUnsavedChanges(dirty);
  const shift = (index: number, offset: number) => {
    const next = [...keys];
    [next[index], next[index + offset]] = [next[index + offset], next[index]];
    setKeys(next);
  };
  const save = () =>
    void write.run(
      () =>
        api.request<PersonalCourseware>(
          `/workspaces/${plan.workspaceId}/courseware/${plan.conceptId}/arrange`,
          'POST',
          { planId: plan.id, expectedRevision: plan.revision, sceneKeys: keys },
          { idempotent: true },
        ),
      onSaved,
    );
  return (
    <section className="lesson-outline" aria-label="学习大纲">
      <div className="outline-heading">
        <div>
          <span className="eyebrow">学习大纲</span>
          <h3>{plan.title}</h3>
        </div>
        <span className="soft-tag">
          <Layers size={14} />
          {keys.length} 个活动
        </span>
      </div>
      <p className="muted">
        调整顺序，或移除暂时不需要的活动。保存后，课堂、教学任务和导出使用同一份新版本。
      </p>
      <ol>
        {keys.map((key, index) => {
          const scene = plan.scenes.find((item) => item.key === key)!;
          return (
            <li key={key}>
              <span className="outline-number">{String(index + 1).padStart(2, '0')}</span>
              <span className={`activity-kind kind-${scene.kind.toLowerCase()}`}>
                {scene.kind === 'EXAMPLE' ? <Code2 size={14} /> : <FileText size={14} />}{' '}
                {kindNames[scene.kind]}
              </span>
              <div className="outline-copy">
                <strong>{scene.title}</strong>
                <p>
                  {scene.prompt ||
                    lessonText({ releaseId: plan.releaseId, excerpt: scene.body }).body.slice(
                      0,
                      100,
                    )}
                </p>
              </div>
              <div className="outline-actions">
                <button
                  className="icon-button"
                  type="button"
                  aria-label={`上移活动 ${index + 1}`}
                  disabled={write.busy || !index}
                  onClick={() => shift(index, -1)}
                >
                  <ArrowUp size={16} />
                </button>
                <button
                  className="icon-button"
                  type="button"
                  aria-label={`下移活动 ${index + 1}`}
                  disabled={write.busy || index === keys.length - 1}
                  onClick={() => shift(index, 1)}
                >
                  <ArrowDown size={16} />
                </button>
                <button
                  className="icon-button"
                  type="button"
                  aria-label={`移除活动 ${index + 1}`}
                  disabled={write.busy || keys.length === 1}
                  onClick={() => setKeys(keys.filter((item) => item !== key))}
                >
                  <X size={16} />
                </button>
              </div>
            </li>
          );
        })}
      </ol>
      <ErrorNotice error={write.error} />
      <div className="outline-footer">
        <span>
          <GripVertical size={15} />
          可调整的个人课堂 · 课程依据保持原版本
        </span>
        <div className="row">
          <button
            disabled={write.busy || !dirty}
            onClick={() => setKeys(plan.scenes.map((scene) => scene.key))}
          >
            <RotateCcw size={15} />
            还原
          </button>
          <button
            className="primary"
            disabled={write.busy || (!dirty && !onEnter)}
            onClick={dirty ? save : onEnter}
          >
            {write.busy ? (
              '正在保存…'
            ) : dirty ? (
              <>
                <Check size={16} />
                保存大纲
              </>
            ) : (
              '进入课堂'
            )}
          </button>
        </div>
      </div>
    </section>
  );
}
