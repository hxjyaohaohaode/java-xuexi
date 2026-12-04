/** Friendly labels for historical teaching-task titles; immutable server metadata is preserved. */
export function artifactLabel(title: string) {
  if (!/^(专家学习草稿|教学审阅意见)\s*·/.test(title)) return title;
  return title
    .split('学生亲自选择的教学素材')[0]
    .replace(/[。\s]+$/u, '')
    .trim();
}
